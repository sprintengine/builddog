import React, { useCallback, useEffect, useMemo, useState, type JSX } from 'react'

import type { InstalledPluginRecord, WorkspaceSkill } from '../../../../shared/electron-api'
import type { ConversationMcpServerAction } from '../../../../shared/conversation-runtime'
import { McpSignInFinish, type ChatMcpActionResult } from '../panels/agentChat/mcpSignIn'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { selectActiveWorkspace, selectActiveWorkspaceId } from '../../store/windowChatViews'
import {
  Badge,
  ChipButton,
  InboxSearchInput,
  LinkButton,
  OutlineButton,
  PrimaryButton,
  SettingCard,
  Spinner,
  Switch,
} from '../ui'
import { ExtensionIcon } from '../ui/ExtensionIcon'
import { SkillMark } from '../ui/SkillMark'
import { useWorkspaceSkills } from '../ui/SkillPickerPopover'
import { mcpIconSlug } from '../ui/mcpIconSlug'
import BuildDogMark from '../brand/BuildDogMark'
import { ConnectorRow, ConnectorSectionHeading } from '../panels/ConnectorsPanel/ConnectorRow'
import { useChatMcpReach } from '../panels/agentChat/chatMcpReach'
import {
  buildMcpRows,
  serverActionFor,
  STATUS_WORD,
  useCliMcpServers,
  type McpRow,
} from '../workspace/agentComposer/SkillsAndMcpsPicker'
import { useExtensionDoorRows, type ExtensionDoorRow } from '../workspace/extensionDoorRows'
import { EXTENSIONS_CATALOGUE_SURFACE_ID } from '../workspace/extensionsPage'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { useSurfaceBackNav } from '../workspace/globalSurface/surfaceBackNav'
import { catalogueHoldingsLine, catalogueTabLabel } from '../workspace/globalSurface/extensions/catalogue/catalogueTabs'
import {
  dispatchExtensionsSurfaceTarget,
  CATALOGUE_VIEWS,
} from '../workspace/globalSurface/extensions/extensionsSurfaceTarget'
import { useSkillSources } from '../workspace/globalSurface/extensions/skills/useSkillSources'
import { useExtensionsBadges } from '../workspace/useExtensionsBadges'
import { openBuildExtension } from './buildExtensionHost'
import { McpServerForm } from './McpServerForm'
import {
  EXTENSIONS_FILTERS,
  extensionsPageView,
  type ExtensionsFilter,
  type ExtensionsKind,
  type ExtensionsPageEntry,
} from './extensionsPageModel'
import { copy as appCopy } from '../../../../shared/copy'
import { plainReason } from '../../utils/reportFailure'
import { extensionsFailed } from './extensionsFailed'

// The Extensions page (owner, 2026-12-03 and 2026-12-04): what the rail's
// Extensions glyph opens, in the main area, with the chats beside it. It
// replaces the Extensions drawer, the Extensions home and the catalogue
// pop-up with one page:
//
//   - a search field, and Browse plugins and skills beside it, which opens the plugins
//     and skills catalogue in the same main area;
//   - five filters: All, Extensions, Plugins, MCP servers, Skills;
//   - what is installed, kind by kind: each extension with Open, each MCP
//     server with its switch and, when it needs one, Sign in or Retry.
//
// No card frame around the page (owner, 2026-12-03), and no count for news:
// a number on a row is for something that waits on the person.

const copy = appCopy.extensions.extensionsPage

/** The list the filters control, for their `aria-controls`. */
const LIST_ID = 'extensions-page-list'

const FILTER_LABEL: Record<ExtensionsFilter, string> = {
  all: copy.all,
  extensions: copy.extensions,
  plugins: copy.plugins,
  mcp: copy.mcpServers,
  skills: copy.skills,
}

/** What each kind is, for a person who has none of it yet. */
const ABOUT: Record<ExtensionsKind, string> = {
  extensions: copy.aboutExtensions,
  plugins: copy.aboutPlugins,
  mcp: copy.aboutMcpServers,
  skills: copy.aboutSkills,
}

const ROW_ICON_SIZE = 30

/** The open form is one for a new server. No server's id is empty. */
const NEW_SERVER = ''

type PageRow = ExtensionsPageEntry & { node: React.ReactNode }

/** Open the catalogue at one place in it, the way every deep link does: latch first, open second. */
function openCatalogueAt(
  target: Parameters<typeof dispatchExtensionsSurfaceTarget>[0],
  openGlobalSurface: (id: string) => void,
): void {
  dispatchExtensionsSurfaceTarget(target)
  openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID)
}

export default function ExtensionsPage(): JSX.Element {
  const back = useSurfaceBackNav()
  // The store holds the filter and the search, so that they are still there
  // when the person comes back from the catalogue, by Back or by its chevron.
  const filter = useWorkspaceStore((s) => s.extensionsPage.filter)
  const query = useWorkspaceStore((s) => s.extensionsPage.query)
  const setFilter = useWorkspaceStore((s) => s.setExtensionsPageFilter)
  const setQuery = useWorkspaceStore((s) => s.setExtensionsPageQuery)
  const openGlobalSurface = useWorkspaceStore((s) => s.openGlobalSurface)
  const openSettings = useWorkspaceStore((s) => s.openSettingsOverlay)
  // The project on this machine that the plugins and skills are read in: the
  // chat beside the page, when it has a folder here.
  const hasProject = useWorkspaceStore((s) => Boolean(selectActiveWorkspace(s)?.folderPath))
  const badges = useExtensionsBadges()

  const extensions = useExtensionRows(badges)
  const plugins = usePluginRows(openGlobalSurface)
  // The MCP server whose form is open.
  const [openServer, setOpenServer] = useState<string | null>(null)
  const mcp = useMcpRows(openServer, setOpenServer)
  const skills = useSkillRows(openGlobalSurface)

  const view = useMemo(
    () => extensionsPageView<PageRow>({ extensions, plugins, mcp, skills }, filter, query),
    [extensions, filter, mcp, plugins, query, skills],
  )

  // The catalogue's own news (a source with updates, a skill that did not
  // install) is read when the catalogue opens on it, so Browse plugins and skills is
  // where it is counted.
  const pluginNews = badges.plugins?.count ?? 0
  const skillNews = badges.skills?.count ?? 0
  const catalogueNews = pluginNews + skillNews
  // Open on the view whose news it is, so the visit reads it; with news on
  // both, or none, the catalogue opens on its usual view.
  const browseCatalogue = (): void => {
    if (skillNews > 0 && pluginNews === 0) {
      openCatalogueAt({ view: CATALOGUE_VIEWS.skills }, openGlobalSurface)
      return
    }
    openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID)
  }
  // A kind with nothing in it says what it is, and has the way to get one beside it.
  const emptySection = (kind: ExtensionsKind): JSX.Element => {
    const needsProject = (kind === 'plugins' || kind === 'skills') && !hasProject
    const browse =
      kind === 'extensions'
        ? { label: copy.browseExtensions, open: () => openSettings({ initialTab: 'modules' }) }
        : kind === 'mcp'
          ? null
          : {
              label: kind === 'plugins' ? copy.browsePlugins : copy.browseSkills,
              open: () => openCatalogueAt({ view: CATALOGUE_VIEWS[kind] }, openGlobalSurface),
            }
    return (
      <SettingCard>
        <div className="flex items-center gap-4 px-4 py-3">
          <p className="m-0 min-w-0 flex-1 text-meta text-[color:var(--text-muted)]">
            {ABOUT[kind]} {needsProject ? copy.noProject : null}
          </p>
          {browse ? (
            <OutlineButton size="sm" onClick={browse.open}>
              {browse.label}
            </OutlineButton>
          ) : null}
        </div>
      </SettingCard>
    )
  }

  const sectionAction = (kind: ExtensionsKind): React.ReactNode => {
    if (kind === 'extensions') {
      return <LinkButton onClick={() => void openBuildExtension()}>{copy.buildOne}</LinkButton>
    }
    if (kind === 'mcp') {
      // Every other "Add a server" (the chat's MCP card, the knowledge base's
      // MCP page in the "+") lands here, on the MCP servers filter.
      return openServer === NEW_SERVER ? null : (
        <LinkButton onClick={() => setOpenServer(NEW_SERVER)}>{copy.addAServer}</LinkButton>
      )
    }
    return null
  }

  return (
    <GlobalSurfaceShell
      ariaLabel={copy.extensions}
      bar={{ title: copy.extensions }}
      onBack={back.onBack}
      canGoBack={back.canGoBack}
    >
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        <div className="mx-auto w-full max-w-4xl space-y-3 px-6 pb-8 pt-5">
          <div className="flex items-center gap-2">
            <InboxSearchInput
              value={query}
              onChange={setQuery}
              ariaLabel={copy.searchExtensions}
              placeholder={copy.searchPlaceholder}
              controlsId={LIST_ID}
            />
            <PrimaryButton
              size="sm"
              onClick={browseCatalogue}
              aria-label={catalogueNews > 0 ? copy.browseCatalogueWithNews(catalogueNews) : undefined}
            >
              {copy.browseCatalogue}
              {catalogueNews > 0 ? <Badge tone="accent" count={catalogueNews} max={99} decorative /> : null}
            </PrimaryButton>
          </div>
          <div
            role="tablist"
            aria-label={copy.showWhich}
            data-control-tab-scope=""
            className="flex flex-wrap items-center gap-1.5"
          >
            {EXTENSIONS_FILTERS.map((option) => (
              <ChipButton
                key={option}
                variant="pill"
                role="tab"
                aria-selected={filter === option}
                aria-current={undefined}
                aria-controls={LIST_ID}
                selected={filter === option}
                onClick={() => setFilter(option)}
              >
                {FILTER_LABEL[option]}
                {option === 'all' || view.counts[option] === 0 ? null : (
                  <span className="tabular-nums font-mono text-micro text-[color:var(--text-subtle)]">
                    {view.counts[option]}
                  </span>
                )}
              </ChipButton>
            ))}
          </div>
          <div id={LIST_ID} role="tabpanel" className="space-y-6 pt-3">
            {view.nothingMatches ? (
              <p className="m-0 text-meta text-[color:var(--text-muted)]" aria-live="polite">
                {copy.nothingMatches(query.trim())}
              </p>
            ) : null}
            {view.sections.map((section) => (
              <section key={section.kind} aria-label={FILTER_LABEL[section.kind]} className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <ConnectorSectionHeading label={FILTER_LABEL[section.kind]} count={section.total || undefined} />
                  </div>
                  {sectionAction(section.kind)}
                </div>
                {section.shown.length > 0 || (section.kind === 'mcp' && openServer === NEW_SERVER) ? (
                  <SettingCard as="ul" ariaLabel={FILTER_LABEL[section.kind]}>
                    {section.kind === 'mcp' && openServer === NEW_SERVER ? (
                      <li className="px-4 py-3">
                        <McpServerForm onClose={() => setOpenServer(null)} />
                      </li>
                    ) : null}
                    {section.shown.map((row) => (
                      <li key={row.key} className="min-w-0">
                        {row.node}
                      </li>
                    ))}
                  </SettingCard>
                ) : query.trim() ? (
                  // Said once, above, when nothing of any kind matches.
                  view.nothingMatches ? null : (
                    <p className="m-0 text-meta text-[color:var(--text-muted)]">{copy.nothingMatches(query.trim())}</p>
                  )
                ) : (
                  emptySection(section.kind)
                )}
                {section.more > 0 ? (
                  <LinkButton onClick={() => setFilter(section.kind)}>{copy.showAll(section.total)}</LinkButton>
                ) : null}
              </section>
            ))}
          </div>
        </div>
      </div>
    </GlobalSurfaceShell>
  )
}

/** Design and each installed extension, each with Open. */
function useExtensionRows(badges: ReturnType<typeof useExtensionsBadges>): PageRow[] {
  const doors = useExtensionDoorRows()
  return useMemo(
    () =>
      doors.map((door: ExtensionDoorRow): PageRow => {
        const Icon = door.Icon
        return {
          key: door.key,
          name: door.label,
          words: [],
          node: (
            <ConnectorRow
              surface="card"
              icon={
                <ExtensionIcon
                  name={door.label}
                  size={ROW_ICON_SIZE}
                  {...(Icon ? { mark: <Icon className="icon-sm" /> } : {})}
                />
              }
              badge={badges[door.rowId]}
              name={door.label}
              actions={
                <OutlineButton size="sm" onClick={door.open} aria-label={copy.openNamed(door.label)}>
                  {copy.open}
                </OutlineButton>
              }
            />
          ),
        }
      }),
    [badges, doors],
  )
}

/**
 * The plugins installed in the project of the chat beside the page. A plugin
 * has no switch of its own; clicking one opens it in the catalogue, where it
 * can be updated or removed.
 */
function usePluginRows(openGlobalSurface: (id: string) => void): PageRow[] {
  const workspaceRoot = useWorkspaceStore((s) => selectActiveWorkspace(s)?.folderPath ?? null)
  const sources = useSkillSources(workspaceRoot)
  return useMemo(
    () =>
      sources.installedPlugins.map((record: InstalledPluginRecord): PageRow => {
        const source = sources.sources.find((candidate) => candidate.id === record.sourceId)
        const from = source ? catalogueTabLabel(source) : undefined
        const holds = catalogueHoldingsLine([
          [record.skillDirNames.length, copy.skill, copy.skillsLower],
          [record.mcpServerIds.length, copy.mcpServer, copy.mcpServersLower],
        ])
        return {
          key: `plugin:${record.sourceId}:${record.pluginId}`,
          name: record.pluginName,
          words: [from, holds],
          node: (
            <ConnectorRow
              surface="card"
              icon={<ExtensionIcon name={record.pluginName} size={ROW_ICON_SIZE} />}
              name={record.pluginName}
              meta={from}
              summary={holds || undefined}
              onOpen={() =>
                openCatalogueAt(
                  { view: CATALOGUE_VIEWS.plugins, sourceId: record.sourceId, pluginId: record.pluginId },
                  openGlobalSurface,
                )
              }
            />
          ),
        }
      }),
    [openGlobalSurface, sources.installedPlugins, sources.sources],
  )
}

/**
 * This machine's MCP servers, each with its switch, and how each is doing as
 * the chat beside the page last saw it, in the words the chat's own picker
 * uses. A server that needs signing in, or that failed, offers Sign in or
 * Retry through that chat's session, where its CLI allows it. Clicking a server
 * of the app's settings opens its form under it.
 */
function useMcpRows(openServer: string | null, setOpenServer: (id: string | null) => void): PageRow[] {
  const installed = useWorkspaceStore((s) => s.appSettings.mcp?.servers)
  const setMcpServerEnabled = useWorkspaceStore((s) => s.setMcpServerEnabled)
  const chatId = useWorkspaceStore(selectActiveWorkspaceId)
  const reach = useChatMcpReach(chatId)
  const [read, setRead] = useState(0)
  const reported = useCliMcpServers(reach?.workspaceRoot ?? null, reach?.cli ?? null, true, read)
  const [busy, setBusy] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, { tone: 'note' | 'error'; text: string }>>({})
  // The sign-ins that wait for the address the browser ended on, by server.
  const [finishing, setFinishing] = useState<Record<string, ChatMcpActionResult['finish']>>({})
  // A sign-in finishes in the browser, after the read that followed the
  // click. Coming back to the window is when it may have finished, so the
  // servers are read again then, and the note that sent the person away goes.
  const awaitingSignIn = Object.values(notes).some((note) => note.tone === 'note')
  useEffect(() => {
    if (!awaitingSignIn) return undefined
    const onFocus = (): void => {
      setRead((count) => count + 1)
      setNotes((current) => Object.fromEntries(Object.entries(current).filter(([, note]) => note.tone !== 'note')))
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [awaitingSignIn])

  const run = useCallback(
    async (row: McpRow, action: ConversationMcpServerAction) => {
      if (!reach?.actions || busy) return
      setBusy(row.id)
      setNotes(({ [row.id]: _dropped, ...rest }) => rest)
      try {
        const result = await reach.actions.run(row.id, action)
        if (!result.ok) {
          setNotes((current) => ({
            ...current,
            [row.id]: { tone: 'error', text: plainReason(extensionsFailed.mcpServerActionFailed, result.message) },
          }))
          return
        }
        if (result.authUrl) {
          void window.api.openExternal(result.authUrl)
          const { finish } = result
          if (finish) setFinishing((current) => ({ ...current, [row.id]: finish }))
          else
            setNotes((current) => ({
              ...current,
              [row.id]: { tone: 'note', text: result.note ?? copy.finishSigningIn },
            }))
        }
        setRead((count) => count + 1)
      } catch (error) {
        setNotes((current) => ({
          ...current,
          [row.id]: { tone: 'error', text: plainReason(extensionsFailed.mcpServerActionFailed, error) },
        }))
      } finally {
        setBusy(null)
      }
    },
    [busy, reach],
  )

  return useMemo(
    () =>
      buildMcpRows(installed ?? {}, reported).map((row): PageRow => {
        const action = serverActionFor(row, reach?.actions?.available)
        // A server in the app's settings is switched on with its switch. One
        // that only the CLI knows has no switch here, so the chat's session
        // turns it on, where its CLI allows it.
        const offered = action === 'enable' && row.state === 'installed' ? null : action
        const state = row.status ? STATUS_WORD[row.status] : undefined
        const failure = row.status === 'failed' && row.error ? `${state}: ${row.error}` : undefined
        const config = row.state === 'installed' ? row.config : undefined
        const open = openServer === row.id
        const note = notes[row.id]
        const finish = finishing[row.id]
        const line = note?.text ?? failure ?? state ?? row.description
        const toned =
          note?.tone === 'error' || row.status === 'failed'
            ? 'text-[color:var(--tone-error)]'
            : row.status === 'needs-auth'
              ? 'text-[color:var(--tone-warn)]'
              : 'text-[color:var(--text-subtle)]'
        const icon =
          row.state === 'included' ? (
            <ExtensionIcon name={row.name} size={ROW_ICON_SIZE} mark={<BuildDogMark className="icon-sm" />} />
          ) : (
            <ExtensionIcon slug={mcpIconSlug(row.id)} name={row.name} icon={row.icon} size={ROW_ICON_SIZE} />
          )
        return {
          key: row.key,
          name: row.name,
          words: [row.id, row.description, state],
          node: (
            <>
              <ConnectorRow
                surface="card"
                icon={icon}
                name={row.name}
                selected={open}
                onOpen={config ? () => setOpenServer(open ? null : row.id) : undefined}
                status={line ? <span className={`truncate ${toned}`}>{line}</span> : undefined}
                actions={
                  <>
                    {busy === row.id ? <Spinner size={12} label={copy.working} /> : null}
                    {offered && busy !== row.id ? (
                      <OutlineButton size="sm" onClick={() => void run(row, offered)}>
                        {offered === 'sign-in' ? copy.signIn : offered === 'enable' ? copy.turnOn : copy.retry}
                      </OutlineButton>
                    ) : null}
                    {config ? (
                      <Switch
                        checked={config.enabled}
                        onChange={(next) => setMcpServerEnabled(row.id, next)}
                        ariaLabel={copy.useServer(row.name)}
                      />
                    ) : null}
                  </>
                }
              />
              {config && open ? (
                <div className="px-4 pb-4 pt-2">
                  <McpServerForm server={config} onClose={() => setOpenServer(null)} />
                </div>
              ) : null}
              {finish && row.status !== 'connected' ? (
                <McpSignInFinish
                  finish={finish}
                  onFinished={() => {
                    setFinishing(({ [row.id]: _gone, ...rest }) => rest)
                    setRead((count) => count + 1)
                  }}
                />
              ) : null}
            </>
          ),
        }
      }),
    [
      busy,
      finishing,
      installed,
      notes,
      openServer,
      reach?.actions?.available,
      reported,
      run,
      setMcpServerEnabled,
      setOpenServer,
    ],
  )
}

/**
 * The skills installed in the project of the chat beside the page, and for
 * every project. Clicking one opens its page in the catalogue.
 */
function useSkillRows(openGlobalSurface: (id: string) => void): PageRow[] {
  const workspaceRoot = useWorkspaceStore((s) => selectActiveWorkspace(s)?.folderPath ?? null)
  const inventory = useWorkspaceSkills(workspaceRoot, null, true)
  return useMemo(
    () =>
      inventory.skills
        .filter((skill: WorkspaceSkill) => skill.installState !== 'available')
        .map((skill): PageRow => ({
          key: `skill:${skill.id}`,
          name: skill.name,
          words: [skill.id, skill.description],
          node: (
            <ConnectorRow
              surface="card"
              icon={<SkillMark name={skill.name} pluginArtwork={skill.pluginArtwork} size={ROW_ICON_SIZE} />}
              name={skill.name}
              summary={skill.description}
              // The catalogue's installed list, where the skill can be updated
              // or removed. An installed skill is named by its folder, and a
              // source names its skills by their path in the repository, so a
              // link to its page there could miss it.
              onOpen={() => openCatalogueAt({ view: CATALOGUE_VIEWS.skills, installed: true }, openGlobalSurface)}
            />
          ),
        })),
    [inventory.skills, openGlobalSurface],
  )
}
