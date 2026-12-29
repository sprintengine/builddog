import assert from 'node:assert/strict'

import type { AppSettings, CliRuntimeSettings } from '../../../../shared/workspace'
import type { Workspace } from '../../../../shared/workspace'
import { useWorkspaceStore } from '../workspaceStore'
import type { ChatListView, DiffViewMode, SettingsOverlayState, SidebarShows } from './settingsSlice'
import { DEFAULT_CHAT_ROW_LAYOUT } from '../../components/workspace/sidebar/chatRowLayout'
import {
  createSettingsSlice,
  DEFAULT_DIFF_OPENS_IN_WINDOW,
  DEFAULT_DIFF_VIEW,
  defaultAppearanceSettings,
  defaultAppSettings,
  defaultKeybindingSettings,
  normalizeAppearanceSettings,
  normalizeAppSettings,
  normalizeCliModelCatalogs,
  normalizeSelectedCli,
  normalizeCliModelSelection,
  normalizeCliPermissionPreset,
  normalizeKeybindingSettings,
  normalizeModuleSettings,
  moduleSettingsNamespace,
  normalizeRecentWorkspaceFolders,
  normalizeNewChatAgentChoice,
  normalizePaneDocks,
  normalizeLayoutTemplates,
  normalizeProjectColors,
  SETTINGS_SURFACE_ID,
  USAGE_SURFACE_ID,
} from './settingsSlice'
import { normalizeTextGenerationSettings } from '../../../../shared/text-generation/contract'
import type { ProjectColorSetting } from '../../utils/projectColor'
import { EXTENSIONS_BROWSE_DEEPLINK } from '../../components/settings/extensionsRoute'
import { consumePendingExtensionsSurfaceTarget } from '../../components/workspace/globalSurface/extensions/extensionsSurfaceTarget'
import { test } from 'vitest'

/** The writing style a profile from before the setting reads as. */
const MATCH_REPOSITORY = { mode: 'repository', instructions: '' }

test('settingsSlice', async () => {
  const workspaceInProject = {
    folderPath: '/Users/example/project',
  } as Workspace

  const normalized = normalizeAppSettings(
    {
      cliRuntimes: {
        codex: { command: 'codex-next' } as CliRuntimeSettings,
      },
      mcp: {
        syncEnabled: true,
        servers: {
          valid: {
            id: ' Valid Server ',
            name: ' Valid Server ',
            transport: 'stdio',
            command: ' npx ',
            args: [' package ', '', 123 as unknown as string],
            enabled: true,
            clients: ['codex', 'opencode', 'bad cli!'],
            scope: 'user',
            source: 'custom',
            riskLevel: 'secrets',
          },
          invalid: {
            id: 'broken',
            name: 'Broken',
            transport: 'stdio',
            clients: ['codex'],
            enabled: true,
          } as never,
        },
      },
      lastSelectedCli: ' ',
      lastAgentSpawnPermissionPreset: 'unsafe' as never,
      projectKnowledgeRoots: {
        '/Users/example/project/': ' docs/knowledge ',
        '/Users/example/bad': '/absolute',
      },
      recentWorkspaceFolders: [' /Users/example/project ', '/Users/example/project/', '', '/Users/example/other'],
    },
    [workspaceInProject],
  )

  assert.equal(normalized.cliRuntimes.codex.command, 'codex-next')
  assert.deepEqual(normalized.hosts, {}, 'no machine settings reads as none')
  assert.equal(normalized.cliRuntimes['claude-code'].command, defaultAppSettings().cliRuntimes['claude-code'].command)
  assert.equal(normalized.cliRuntimes.claude, undefined)
  assert.equal(normalized.lastSelectedCli, 'claude-code')
  assert.equal(normalized.mcp.syncEnabled, true)
  assert.deepEqual(Object.keys(normalized.mcp.servers), ['valid-server'])
  // As they were typed: a quoted space, or an empty argument, is one that the server is given.
  assert.deepEqual(normalized.mcp.servers['valid-server'].args, [' package ', ''])
  assert.deepEqual(normalized.mcp.servers['valid-server'].clients, ['codex', 'opencode', 'bad-cli'])
  assert.equal(normalized.lastAgentSpawnPermissionPreset, 'auto', 'a value no version wrote takes the default')
  assert.deepEqual(normalized.projectKnowledgeRoots, {
    '/Users/example/project': 'docs/knowledge',
  })
  assert.deepEqual(normalized.recentWorkspaceFolders, ['/Users/example/project', '/Users/example/other'])
  assert.deepEqual(normalized.keybindings, defaultKeybindingSettings())

  // --- Keybinding settings --------------------------------------------------
  assert.deepEqual(
    normalizeAppSettings({}, []).keybindings,
    { overrides: {}, disabled: {} },
    'missing keybindings migrate to safe empty deltas',
  )

  const normalizedKeybindings = normalizeAppSettings(
    {
      keybindings: {
        overrides: {
          'commandPalette.open': [' CmdOrCtrl + K ', 'Primary+K', 'Ctrl + +', 'Hyper+Nope'],
          'app.settings.open': ['Primary+,'],
          'unknown.command': ['Primary+L'],
          'editor.save': 'Primary+S' as never,
        },
        disabled: {
          'retired.command': true,
          'app.settings.open': false,
          'unknown.command': true,
          'terminal.new': 'yes' as never,
        },
      },
    },
    [],
  )
  assert.deepEqual(
    normalizedKeybindings.keybindings.overrides,
    {
      'commandPalette.open': ['primary+k', 'ctrl++'],
      'app.settings.open': ['primary+,'],
      // Ids outside the static shell registry are kept on purpose: module
      // command deltas are stored by id and filtered at consumption, so they
      // survive module disable/enable (and uninstall/reinstall) cycles.
      'unknown.command': ['primary+l'],
    },
    'normalization keeps valid overrides (including unregistered ids), collapses duplicates, and drops malformed entries',
  )
  assert.deepEqual(
    normalizedKeybindings.keybindings.disabled,
    { 'retired.command': true, 'unknown.command': true },
    'normalization keeps true disabled flags by id; non-true and malformed flags are dropped',
  )

  assert.deepEqual(
    normalizeKeybindingSettings({
      overrides: { 'commandPalette.open': ['Primary+K', 'Primary+K', 'Ctrl+K then Ctrl+S then Ctrl+P'] },
      disabled: { 'commandPalette.open': true },
    }),
    {
      overrides: { 'commandPalette.open': ['primary+k'] },
      disabled: { 'commandPalette.open': true },
    },
    'standalone keybinding normalization rejects duplicates and invalid chords',
  )

  // Each of the four presets reads as itself. An absent value, or one that is
  // not a preset, reads as the default.
  const migration: Array<[unknown, 'none' | 'manual' | 'auto' | 'bypass']> = [
    ['none', 'none'],
    ['bypass', 'bypass'],
    ['manual', 'manual'],
    ['auto', 'auto'],
    [undefined, 'auto'],
    [null, 'auto'],
    ['nonsense', 'auto'],
    [42, 'auto'],
  ]
  for (const [stored, expected] of migration) {
    assert.equal(normalizeCliPermissionPreset(stored), expected, `${String(stored)} reads as ${expected}`)
  }

  // New-chat agent choice: the three spawn kinds round-trip; only malformed
  // shapes and missing values use the first-run choice, which is Conversation.
  assert.deepEqual(normalizeNewChatAgentChoice({ kind: 'terminal' }), { kind: 'terminal' })
  assert.deepEqual(normalizeNewChatAgentChoice({ kind: 'conversation' }), { kind: 'conversation' })
  assert.deepEqual(normalizeNewChatAgentChoice({ kind: 'general' }), { kind: 'general' })
  assert.deepEqual(normalizeNewChatAgentChoice({ kind: 'bogus' }), { kind: 'conversation' })
  assert.deepEqual(normalizeNewChatAgentChoice(undefined), { kind: 'conversation' })
  assert.deepEqual(normalizeNewChatAgentChoice('terminal'), { kind: 'conversation' })
  assert.deepEqual(defaultAppSettings().lastNewChatAgent, { kind: 'conversation' })

  // A model override keeps only a well-formed { cli, model } pair.
  assert.deepEqual(normalizeCliModelSelection({ cli: 'claude-code', model: ' opus ' }), {
    cli: 'claude-code',
    model: 'opus',
  })
  assert.equal(normalizeCliModelSelection({ cli: '', model: 'opus' }), null)
  assert.equal(normalizeCliModelSelection({ cli: 'codex' } as never), null)
  // The reasoning-effort level rides the same selection. A level with no model is
  // a real choice ("the CLI's default model at high effort") and survives; a
  // selection with neither is not an override at all.
  assert.deepEqual(normalizeCliModelSelection({ cli: 'claude-code', model: 'opus', reasoning: ' high ' }), {
    cli: 'claude-code',
    model: 'opus',
    reasoning: 'high',
  })
  assert.deepEqual(normalizeCliModelSelection({ cli: 'codex', model: '', reasoning: 'xhigh' }), {
    cli: 'codex',
    model: '',
    reasoning: 'xhigh',
  })
  assert.equal(normalizeCliModelSelection({ cli: 'codex', model: '', reasoning: '   ' }), null)
  assert.deepEqual(normalizeCliModelSelection({ cli: 'codex', model: 'gpt-5.5', reasoning: 42 } as never), {
    cli: 'codex',
    model: 'gpt-5.5',
  })
  const modelNormalized = normalizeAppSettings(
    {
      cliRuntimes: {
        codex: {
          command: 'codex',
          models: [' gpt-5-codex ', '', 'gpt-5-codex', 'o4-mini'],
          removedModels: [' gpt-old ', '', 'gpt-old'],
        },
      },
    },
    [],
  )
  assert.deepEqual(modelNormalized.cliRuntimes.codex.models, ['gpt-5-codex', 'o4-mini'])
  assert.deepEqual(modelNormalized.cliRuntimes.codex.removedModels, ['gpt-old'])
  assert.equal(modelNormalized.cliRuntimes['claude-code'].models, undefined)
  assert.equal('cliModelDefaults' in modelNormalized, false)
  // cliModelCatalog: what each CLI reported about itself, app-owned and kept
  // strictly apart from the user's own ids in cliRuntimes[cli].models.
  assert.equal(normalizeCliModelCatalogs(undefined), undefined)
  assert.equal(normalizeCliModelCatalogs('not an object'), undefined)
  assert.equal(
    normalizeCliModelCatalogs({ codex: { models: [{ id: 'gpt-5.6' }], source: 'argv-probe' } }),
    undefined,
    'an entry with no fetch timestamp is dropped rather than repaired',
  )
  assert.equal(
    normalizeCliModelCatalogs({
      codex: { models: [{ id: 'gpt-5.6' }], fetchedAt: '2026-07-26T00:00:00Z', source: 'guessed' },
    }),
    undefined,
    'an entry whose source is not a known probe kind is dropped',
  )
  assert.equal(
    normalizeCliModelCatalogs({
      codex: { models: 'gpt-5.6', fetchedAt: '2026-07-26T00:00:00Z', source: 'argv-probe' },
    }),
    undefined,
    'an entry whose models is not an array is dropped',
  )
  assert.deepEqual(
    normalizeCliModelCatalogs({
      codex: {
        models: [
          {
            id: ' gpt-5.6 ',
            displayName: ' GPT-5.6 ',
            contextWindow: 272000,
            effortLevels: ['low', '', 'high'],
            supportsFastMode: true,
          },
          { id: 'gpt-5.6' },
          { id: '   ' },
          'not a model',
          { id: 'gpt-5.4', contextWindow: -1, effortLevels: [], displayName: '   ', supportsFastMode: 'yes' },
        ],
        fetchedAt: ' 2026-07-26T00:00:00Z ',
        source: 'argv-probe',
        cliVersion: ' 0.60.0 ',
      },
      '  ': { models: [], fetchedAt: '2026-07-26T00:00:00Z', source: 'argv-probe' },
    }),
    {
      codex: {
        models: [
          {
            id: 'gpt-5.6',
            displayName: 'GPT-5.6',
            contextWindow: 272000,
            effortLevels: ['low', 'high'],
            supportsFastMode: true,
          },
          { id: 'gpt-5.4' },
        ],
        fetchedAt: '2026-07-26T00:00:00Z',
        source: 'argv-probe',
        cliVersion: '0.60.0',
      },
    },
    'rows are trimmed and deduped by id; wrong-typed fields drop to absent, not to a coerced value',
  )
  assert.deepEqual(
    normalizeCliModelCatalogs({
      'claude-code': { models: [], fetchedAt: '2026-07-26T00:00:00Z', source: 'agent-sdk' },
    }),
    { 'claude-code': { models: [], fetchedAt: '2026-07-26T00:00:00Z', source: 'agent-sdk' } },
    'a CLI that answered with no models keeps its entry — "listed nothing" is not "never probed"',
  )
  const catalogNormalized = normalizeAppSettings(
    {
      cliRuntimes: { codex: { command: 'codex', models: ['o4-mini'] } },
      cliModelCatalog: {
        codex: { models: [{ id: 'gpt-5.6' }], fetchedAt: '2026-07-26T00:00:00Z', source: 'argv-probe' },
        grok: { models: [{ id: 'grok-4' }], source: 'argv-probe' },
      },
    } as never,
    [],
  )
  assert.deepEqual(
    catalogNormalized.cliModelCatalog,
    { codex: { models: [{ id: 'gpt-5.6' }], fetchedAt: '2026-07-26T00:00:00Z', source: 'argv-probe' } },
    'normalizeAppSettings carries a well-formed catalog and drops a malformed one',
  )
  assert.deepEqual(
    catalogNormalized.cliRuntimes.codex.models,
    ['o4-mini'],
    'the discovered catalog never leaks into the user list for the same CLI',
  )

  assert.deepEqual(normalizeRecentWorkspaceFolders(['/A', '/a/', '/B'], ['/C', '/b']), ['/A', '/B', '/C'])
  // A folder in a WSL distribution is one project under either name of its share.
  assert.deepEqual(
    normalizeRecentWorkspaceFolders(
      ['\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'],
      ['\\\\wsl$\\Ubuntu\\home\\dev\\app', 'C:\\code\\app', 'c:/code/app/'],
    ),
    ['\\\\wsl.localhost\\Ubuntu\\home\\dev\\app', 'C:\\code\\app'],
  )
  // A project cloned or made from New chat is listed straight away, at the
  // head of the recent folders, before any chat is started in it.
  useWorkspaceStore.setState((state) => {
    state.appSettings.recentWorkspaceFolders = ['/Users/dev/app', '/Users/dev/clone']
  })
  useWorkspaceStore.getState().rememberProjectFolder('/Users/dev/clone/')
  assert.deepEqual(useWorkspaceStore.getState().appSettings.recentWorkspaceFolders, [
    '/Users/dev/clone/',
    '/Users/dev/app',
  ])

  // The distribution a Windows folder was last opened on is kept with it, over
  // a restart, until the folder is opened on this PC.
  const { rememberProjectFolder } = useWorkspaceStore.getState()
  const hosts = () => useWorkspaceStore.getState().appSettings.projectHosts
  const restarted = () => normalizeAppSettings(structuredClone(useWorkspaceStore.getState().appSettings), [])
  rememberProjectFolder('C:\\code\\App', 'wsl:Ubuntu')
  rememberProjectFolder('C:\\code\\here', 'local')
  assert.deepEqual(hosts(), { 'c:/code/app': 'wsl:Ubuntu' })
  assert.deepEqual(restarted().projectHosts, { 'c:/code/app': 'wsl:Ubuntu' })
  rememberProjectFolder('c:/code/app/')
  assert.deepEqual(hosts(), { 'c:/code/app': 'wsl:Ubuntu' }, 'an opening that names no machine changes nothing')
  rememberProjectFolder('C:\\code\\app', 'local')
  assert.deepEqual(hosts(), {})
  // A folder that is no longer listed takes its entry with it, and a damaged one is dropped.
  assert.deepEqual(
    normalizeAppSettings(
      {
        recentWorkspaceFolders: ['C:\\code\\app', 'C:\\code\\odd'],
        projectHosts: { 'c:/code/app': 'wsl:Debian', 'c:/gone': 'wsl:Debian', 'c:/code/odd': 'elsewhere' as never },
      },
      [],
    ).projectHosts,
    { 'c:/code/app': 'wsl:Debian' },
  )

  const carrier = {
    workspaces: [
      {
        folderPath: '/Users/example/project',
      } as Workspace,
    ],
    appSettings: defaultAppSettings(),
    settingsOverlay: { initialTab: null, checkForUpdatesRequestId: null } as SettingsOverlayState,
    extensionsPage: { filter: 'all' as const, query: '' },
    automationsOverlay: { open: false, projectPath: null, runTarget: null },
    activeGlobalSurface: null as string | null,
    activeModalSurface: null as string | null,
    activeModalSurfaceWorkspaceId: null as string | null,
    chatListView: 'projects' as ChatListView,
    sidebarShows: 'both' as SidebarShows,
    chatRowLayout: DEFAULT_CHAT_ROW_LAYOUT,
    sidebarCollapsed: false,
    sidebarWidth: 280,
    openFilesInExternalWindow: true,
    diffOpensInWindow: true,
    diffView: 'side-by-side' as DiffViewMode,
    checkCliVersions: true,
    checkCliVersionsChosen: false,
    agentConfigAdoptionResult: null,
  }
  const slice = createSettingsSlice((mutator) => mutator(carrier))
  // Settings is a PAGE (owner, 2026-12-03; a modal from 2026-09-01): opening it
  // routes the main area, and `settingsOverlay` holds the REQUEST — which
  // section, and whether an update check was asked for.
  slice.openSettingsOverlay({ initialTab: 'integrations', checkForUpdates: true })
  assert.equal(carrier.activeGlobalSurface, SETTINGS_SURFACE_ID, 'settings opens as a page')
  assert.equal(carrier.activeModalSurface, null, 'and not as a pop-up')
  assert.equal(carrier.settingsOverlay.initialTab, 'integrations')
  assert.equal(typeof carrier.settingsOverlay.checkForUpdatesRequestId, 'number')
  slice.closeSettingsOverlay()
  assert.equal(carrier.activeGlobalSurface, null, 'closing settings leaves the page')
  assert.deepEqual(carrier.settingsOverlay, { initialTab: null, checkForUpdatesRequestId: null })

  // An opener that knows which machine its news is about (a CLI update is This
  // PC's) names it, and each open is a new request so an Agents tab already
  // showing another machine still moves. A plain open carries none.
  // Re-read through the declared type: the deepEqual above narrowed it.
  const overlay = (): SettingsOverlayState => carrier.settingsOverlay
  slice.openSettingsOverlay({ initialTab: 'agents', agentsMachine: 'local' })
  const first = overlay().agentsMachineRequest
  assert.equal(first?.hostId, 'local')
  slice.openSettingsOverlay({ initialTab: 'agents', agentsMachine: 'local' })
  assert.ok(
    (overlay().agentsMachineRequest?.requestId ?? 0) > (first?.requestId ?? 0),
    'a second open is a second request',
  )
  slice.openSettingsOverlay({ initialTab: 'agents' })
  assert.equal(overlay().agentsMachineRequest, undefined, 'a plain open names no machine')
  slice.openSettingsOverlay({ initialTab: 'agents', agentsMachine: 'local' })
  slice.closeSettingsOverlay()
  assert.deepEqual(
    carrier.settingsOverlay,
    { initialTab: null, checkForUpdatesRequestId: null },
    'closing clears it with the rest of the request',
  )

  // Where a diff opens. The window is the out-of-the-box
  // answer, and the flip is a
  // plain setter, because the two band buttons that write it are the whole UI.
  assert.equal(DEFAULT_DIFF_OPENS_IN_WINDOW, true, 'a diff opens in its own window until the person says otherwise')
  assert.equal(slice.diffOpensInWindow, true, 'the slice starts on the default')
  slice.setDiffOpensInWindow(false)
  assert.equal(carrier.diffOpensInWindow, false, '"Show in the app" flips the diff home to the pane tab')
  slice.setDiffOpensInWindow(true)
  assert.equal(carrier.diffOpensInWindow, true, 'and "Open in separate window" flips it back')

  // How a diff is DRAWN. Two panes is the default; the diff window's icon-only toggle is the only writer, and it is
  // app-wide because it is how this person reads a diff rather than a property of
  // one file.
  assert.equal(DEFAULT_DIFF_VIEW, 'side-by-side', 'a diff opens side by side until the person says otherwise')
  assert.equal(slice.diffView, 'side-by-side', 'the slice starts on the default')
  slice.setDiffView('unified')
  assert.equal(carrier.diffView, 'unified', 'the toggle persists the unified reading')
  slice.setDiffView('side-by-side')
  assert.equal(carrier.diffView, 'side-by-side', 'and back')

  // Closing settings never closes somebody ELSE's page or modal.
  carrier.activeModalSurface = 'notebooks'
  carrier.activeGlobalSurface = 'changelog'
  slice.closeSettingsOverlay()
  assert.equal(carrier.activeModalSurface, 'notebooks', 'another open modal survives a settings close')
  assert.equal(carrier.activeGlobalSurface, 'changelog', 'another open page survives a settings close')
  carrier.activeModalSurface = null
  carrier.activeGlobalSurface = null

  // openExtensionsSurface opens the plugins and skills catalogue as a page in
  // the main area (owner, 2026-12-03: no pop-up windows). The caller can be on
  // the Settings page (Settings › Extensions "Browse marketplace"): the
  // catalogue replaces the page, and its section stays in the request, so Back
  // returns to it.
  carrier.activeGlobalSurface = SETTINGS_SURFACE_ID
  carrier.settingsOverlay = { initialTab: 'modules', checkForUpdatesRequestId: null }
  slice.openExtensionsSurface()
  assert.equal(carrier.activeGlobalSurface, 'extensions', 'Browse marketplace opens the catalogue page')
  assert.equal(carrier.activeModalSurface, null, 'and no pop-up')
  assert.equal('connectorsSurface' in carrier, false, 'the modal-era store flag is gone')
  assert.equal(carrier.settingsOverlay.initialTab, 'modules', 'the Settings request keeps its section for Back')
  carrier.activeGlobalSurface = 'changelog'
  slice.openGlobalSurface('extensions')
  assert.equal(carrier.activeGlobalSurface, 'extensions', 'the surface id opens the page, whoever asks')
  assert.equal(carrier.activeModalSurface, null)
  carrier.activeGlobalSurface = null

  // A door underneath survives a modal's open/close round-trip: the modal is a
  // float over the card region, not a routing of it.
  carrier.activeGlobalSurface = 'changelog'
  slice.openModalSurface('notebooks')
  assert.equal(carrier.activeModalSurface, 'notebooks')
  assert.equal(carrier.activeGlobalSurface, 'changelog', 'the door under the modal stays put')
  slice.closeModalSurface()
  assert.equal(carrier.activeGlobalSurface, 'changelog', 'closing the modal lands back on the door')

  // The opener's workspace rides with the modal (D5/WP-C): the pane strip passes
  // the workspace it was picked in, and the shell hands it to the surface body —
  // a modal floats over the window, so this is the only thing that says which
  // workspace it acts on. It is set, replaced and cleared with the modal itself,
  // never left behind for the next one to inherit.
  slice.openModalSurface('notebooks', { workspaceId: 'ws-7' })
  assert.equal(carrier.activeModalSurfaceWorkspaceId, 'ws-7', 'the opener records its workspace')
  slice.closeModalSurface()
  assert.equal(carrier.activeModalSurfaceWorkspaceId, null, 'and closing the modal takes it')
  slice.openModalSurface('notebooks', { workspaceId: 'ws-7' })
  slice.openModalSurface('notebooks')
  assert.equal(
    carrier.activeModalSurfaceWorkspaceId,
    null,
    'an opener with no workspace clears the last one — a stale id would act on a workspace nobody named',
  )
  slice.openModalSurface('notebooks', { workspaceId: 'ws-7' })
  slice.openSettingsOverlay()
  assert.equal(carrier.activeModalSurface, null, 'the Settings page closes the modal, as any page does')
  assert.equal(carrier.activeModalSurfaceWorkspaceId, null, 'and the workspace it was opened from')
  slice.closeSettingsOverlay()
  slice.openModalSurface('notebooks', { workspaceId: 'ws-7' })
  slice.openGlobalSurface('changelog')
  assert.equal(carrier.activeModalSurfaceWorkspaceId, null, 'and a door open clears it with the modal it closes')
  slice.closeGlobalSurface()
  carrier.activeGlobalSurface = null

  // The reverse is NOT symmetric: opening a door closes the modal, or a history
  // step to a door would mount it invisibly behind the modal's scrim.
  slice.openModalSurface('notebooks')
  slice.openGlobalSurface('changelog')
  assert.equal(carrier.activeGlobalSurface, 'changelog')
  assert.equal(carrier.activeModalSurface, null, 'a door open closes the modal over it')
  slice.openModalSurface('notebooks')
  slice.openExtensionsSurface()
  assert.equal(carrier.activeModalSurface, null, 'the catalogue page closes the modal it was opened from')
  assert.equal(carrier.activeGlobalSurface, 'extensions')
  slice.closeGlobalSurface()
  carrier.activeGlobalSurface = null
  carrier.activeModalSurface = null

  // The door-routed full-page surface (global-surfaces epic 1704) is a mount kind,
  // not an overlay: openGlobalSurface sets the active surface id, closeGlobalSurface
  // clears it. Per-window and transient (unsynced/unpersisted — see
  // extractSettingsFields, which omits it), like the other per-window flags.
  slice.openGlobalSurface('roadmap')
  assert.equal(carrier.activeGlobalSurface, 'roadmap')
  slice.openGlobalSurface('changelog')
  assert.equal(carrier.activeGlobalSurface, 'changelog', 'opening another door replaces the active surface')
  slice.closeGlobalSurface()
  assert.equal(carrier.activeGlobalSurface, null)

  // `openRoadmapSurface` is gone with the Roadmap door it named: a named
  // convenience for a surface nothing registers any more is an action whose only
  // caller is its own test. `openGlobalSurface('roadmap')` above is the whole
  // mechanism, and it is what the convenience had been reduced to.
  assert.equal('openRoadmapSurface' in slice, false, 'the retired door takes its named opener with it')
  assert.equal('roadmapSurface' in carrier, false, 'the legacy overlay store flag is gone')

  // The Extensions browse deep-link opens the catalogue page, not a settings
  // overlay.
  {
    carrier.activeModalSurface = null
    carrier.activeGlobalSurface = null
    carrier.settingsOverlay = { initialTab: null, checkForUpdatesRequestId: null }
    consumePendingExtensionsSurfaceTarget()
    slice.openSettingsOverlay({ initialTab: EXTENSIONS_BROWSE_DEEPLINK })
    assert.equal(carrier.activeGlobalSurface, 'extensions', 'the deep-link routes to the catalogue page')
    assert.equal(carrier.activeModalSurface, null, 'and opens no pop-up')
    assert.equal(carrier.settingsOverlay.initialTab, null, 'and names no settings section')
    assert.deepEqual(consumePendingExtensionsSurfaceTarget(), { view: 'plugins' }, 'on the Plugins view')
  }

  // The app-wide agent-spawn permission preset is an explicit user pick, so it is
  // stored exactly as chosen rather than snapping back to the app-wide bypass
  // default.
  slice.setLastAgentSpawnPermissionPreset('bypass')
  assert.equal(carrier.appSettings.lastAgentSpawnPermissionPreset, 'bypass')
  slice.setLastAgentSpawnPermissionPreset('none')
  assert.equal(carrier.appSettings.lastAgentSpawnPermissionPreset, 'none')
  slice.setLastAgentSpawnPermissionPreset('manual')
  assert.equal(carrier.appSettings.lastAgentSpawnPermissionPreset, 'manual')

  const store = useWorkspaceStore.getState()
  store.setLastSelectedCli('codex')
  assert.equal(useWorkspaceStore.getState().appSettings.lastSelectedCli, 'codex')

  store.setCliRuntime('codex', { command: 'codex', models: ['o4-mini'] })
  store.setCliModelCatalog('codex', {
    models: [{ id: 'gpt-5.6' }, { id: 'gpt-5.4' }],
    fetchedAt: '2026-07-26T00:00:00Z',
    source: 'argv-probe',
  })
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.cliModelCatalog?.codex?.models,
    [{ id: 'gpt-5.6' }, { id: 'gpt-5.4' }],
    'setCliModelCatalog records what the CLI reported',
  )
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.cliRuntimes.codex.models,
    ['o4-mini'],
    'writing the discovered catalog leaves the user list for that CLI untouched',
  )
  store.setCliModelCatalog('codex', {
    models: [{ id: 'gpt-5.6' }],
    fetchedAt: '2026-07-27T00:00:00Z',
    source: 'argv-probe',
  })
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.cliModelCatalog?.codex?.models,
    [{ id: 'gpt-5.6' }],
    'a second probe replaces that CLI entry wholesale — a model it stopped listing is gone',
  )
  store.setCliModelCatalog('codex', { models: [{ id: 'gpt-5.6' }], fetchedAt: '', source: 'argv-probe' })
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.cliModelCatalog?.codex?.models,
    [{ id: 'gpt-5.6' }],
    'an unusable payload leaves the last good catalog in place instead of wiping it',
  )
  store.setCliModelCatalog('codex', null)
  assert.equal(
    useWorkspaceStore.getState().appSettings.cliModelCatalog,
    undefined,
    'clearing the only entry leaves no empty catalog behind',
  )

  // The remembered agent-spawn model. Reasoning effort is per-CLI (owner ruling
  // 2026-07-26): it outlives a model change within the CLI — including a switch
  // to the CLI's own default model — and is dropped when the CLI changes,
  // because level sets do not transfer.
  const lastAgentModel = () => useWorkspaceStore.getState().appSettings.lastSelectedAgentModel
  store.setLastSelectedAgentModel({ cli: 'claude-code', model: 'opus' })
  assert.deepEqual(lastAgentModel(), { cli: 'claude-code', model: 'opus' })
  store.setLastSelectedAgentModel(null)
  assert.equal(lastAgentModel(), null)

  store.setLastSelectedAgentReasoning('codex', 'high')
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'codex', model: '', reasoning: 'high' },
    'a level can be set before any model is chosen',
  )
  store.setLastSelectedAgentModel({ cli: 'codex', model: 'gpt-5.6-sol' })
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'codex', model: 'gpt-5.6-sol', reasoning: 'high' },
    'choosing a model within the same CLI keeps the level',
  )
  store.setLastSelectedAgentModel({ cli: 'codex', model: '' })
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'codex', model: '', reasoning: 'high' },
    'choosing the CLI default model keeps the level',
  )
  store.setLastSelectedAgentModel({ cli: 'claude-code', model: 'claude-opus-5' })
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'claude-code', model: 'claude-opus-5' },
    'switching CLI drops a level chosen for the previous CLI',
  )
  store.setLastSelectedAgentReasoning('codex', 'ultra')
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'codex', model: '', reasoning: 'ultra' },
    'a level for another CLI starts that CLI on its own default model',
  )
  store.setLastSelectedAgentReasoning('codex', null)
  assert.equal(lastAgentModel(), null, 'clearing the only remaining choice leaves no empty selection behind')
  store.setLastSelectedAgentModel({ cli: 'codex', model: 'gpt-5.5' })
  store.setLastSelectedAgentReasoning('codex', 'xhigh')
  store.setLastSelectedAgentReasoning('codex', '   ')
  assert.deepEqual(lastAgentModel(), { cli: 'codex', model: 'gpt-5.5' }, 'clearing the level keeps the model')
  store.setLastSelectedAgentReasoning('codex', 'high')
  store.setLastSelectedAgentModel(null)
  assert.equal(lastAgentModel(), null, 'an explicit null clears the whole selection, level included')
  // Retiring a custom model id must retire it as a remembered launch default too:
  // a surface still naming it would pass `--model <deleted id>` and the agent dies
  // on a model nothing offers.
  store.setLastSelectedAgentModel({ cli: 'claude-code', model: 'fable-5.1' })
  store.forgetCliModels('codex', ['fable-5.1'])
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'claude-code', model: 'fable-5.1' },
    'retiring the id on another CLI leaves this default untouched',
  )
  store.forgetCliModels('claude-code', ['fable-5.1'])
  assert.equal(lastAgentModel(), null, 'a default naming the retired id for that CLI falls back to the CLI default')
  store.setLastSelectedAgentModel({ cli: 'claude-code', model: 'fable-5.1' })
  store.setLastSelectedAgentReasoning('claude-code', 'high')
  store.forgetCliModels('claude-code', ['  fable-5.1  '])
  assert.deepEqual(
    lastAgentModel(),
    { cli: 'claude-code', model: '', reasoning: 'high' },
    'the level survives — it was chosen for the CLI, not for the model that went away',
  )
  store.forgetCliModels('claude-code', ['', '   '])
  assert.deepEqual(lastAgentModel(), { cli: 'claude-code', model: '', reasoning: 'high' }, 'a blank id forgets nothing')
  store.setLastSelectedAgentModel(null)

  store.setCommandKeybindings('commandPalette.open', ['Primary+Shift+P', 'CmdOrCtrl+Shift+P', 'Ctrl + +', 'bad-key'])
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.keybindings.overrides['commandPalette.open'],
    ['primary+shift+p', 'ctrl++'],
    'setCommandKeybindings normalizes and deduplicates overrides',
  )
  store.setCommandKeybindingDisabled('commandPalette.open', true)
  assert.equal(
    useWorkspaceStore.getState().appSettings.keybindings.disabled['commandPalette.open'],
    true,
    'setCommandKeybindingDisabled persists true flags',
  )
  store.setCommandKeybindingDisabled('commandPalette.open', false)
  assert.equal(
    useWorkspaceStore.getState().appSettings.keybindings.disabled['commandPalette.open'],
    undefined,
    're-enabling deletes the disabled flag',
  )
  store.setCommandKeybindingDisabled('retired.command', true)
  store.resetCommandKeybindings('commandPalette.open')
  assert.equal(
    useWorkspaceStore.getState().appSettings.keybindings.overrides['commandPalette.open'],
    undefined,
    'resetCommandKeybindings removes one command override',
  )
  assert.equal(
    useWorkspaceStore.getState().appSettings.keybindings.disabled['retired.command'],
    true,
    'resetCommandKeybindings leaves other command disabled flags alone',
  )
  store.resetAllKeybindings()
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.keybindings,
    { overrides: {}, disabled: {} },
    'resetAllKeybindings clears all persisted keybinding deltas',
  )

  // setCliRuntime on a plugin-id key (no bundled default) must NOT pin the command
  // to the plugin id when only its models are set; a blank command resolves
  // to the manifest binary at launch.
  store.setCliRuntime('opencode', { models: ['big-pickle'] })
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.cliRuntimes.opencode,
    { command: '', models: ['big-pickle'] },
    'plugin-id row defaults to a blank command, not the plugin id',
  )
  // A bundled key keeps its existing command default behavior.
  store.setCliRuntime('codex', { command: 'codex-x' })
  assert.equal(useWorkspaceStore.getState().appSettings.cliRuntimes.codex.command, 'codex-x')

  store.setSidebarCollapsed(true)
  assert.equal(useWorkspaceStore.getState().sidebarCollapsed, true)

  // --- Module settings namespace (contributed settings sections) --------------
  // Values live under `module:<id>` in appSettings.moduleSettings: real
  // persistence through the existing app-settings path, keyed so module values
  // can never collide with shell settings keys.
  assert.equal(moduleSettingsNamespace('demo-module'), 'module:demo-module')
  assert.deepEqual(
    normalizeModuleSettings({
      'module:demo-module': { greeting: 'hello', count: 2 },
      'module:': { dropped: true },
      'not-namespaced': { dropped: true },
      'module:bad-entry': 'not-an-object',
      'module:array-entry': ['dropped'],
    }),
    { 'module:demo-module': { greeting: 'hello', count: 2 } },
    'normalization keeps only namespaced object entries',
  )

  store.setModuleSettingValue('demo-module', 'greeting', 'hello')
  store.setModuleSettingValue('demo-module', 'count', 2)
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.moduleSettings['module:demo-module'],
    { greeting: 'hello', count: 2 },
    'setModuleSettingValue writes into the module namespace',
  )
  store.setModuleSettingValue('demo-module', 'greeting', undefined)
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.moduleSettings['module:demo-module'],
    { count: 2 },
    'undefined deletes the key',
  )
  // Module enablement is orthogonal to the namespace: disabling and re-enabling
  // the module never touches stored values, so they survive the cycle.
  store.setModuleEnabled('demo-module', false)
  store.setModuleEnabled('demo-module', true)
  assert.deepEqual(
    useWorkspaceStore.getState().appSettings.moduleSettings['module:demo-module'],
    { count: 2 },
    'module settings survive a disable/enable cycle',
  )
  // Round-trip through the persistence normalizer (what app restart replays).
  assert.deepEqual(
    normalizeAppSettings({ moduleSettings: useWorkspaceStore.getState().appSettings.moduleSettings }, [])
      .moduleSettings,
    { 'module:demo-module': { count: 2 } },
    'module settings survive the persisted-settings normalization round trip',
  )

  // --- Retired Design Wizard transport setting --------------------------------
  // The Design Wizard was deleted 2026-09-08 and its `guidedBriefConversationSessions`
  // opt-in went with it. A profile written by an older build still carries the key;
  // normalizeAppSettings rebuilds the blob from known fields, so it is dropped
  // rather than carried forward — the same treatment every other retired key gets.
  const staleTransportProfile = normalizeAppSettings(
    { guidedBriefConversationSessions: true, guidedBriefConversationSessionsOptInReset: true } as never,
    [],
  )
  assert.equal(
    'guidedBriefConversationSessions' in staleTransportProfile,
    false,
    'the retired Design Wizard transport opt-in is dropped at hydration',
  )
  assert.equal(
    'guidedBriefConversationSessionsOptInReset' in staleTransportProfile,
    false,
    'its one-time reset stamp is dropped with it',
  )

  // Appearance: windowMaterial is a second axis beside theme. A new install
  // opens on the comfortable chat column (owner ruling 2026-10-04).
  assert.deepEqual(defaultAppearanceSettings(), {
    theme: 'system',
    systemLightTheme: 'light',
    systemDarkTheme: 'dark',
    windowMaterial: 'glass',
    chatContrast: 100,
    chatWidth: 'comfortable',
    clockFormat: 'system',
    replyStreaming: 'live',
    agentCharacters: true,
    dog: false,
    usageLimits: true,
    chatPills: true,
    composerTrayMinimised: false,
    quietProjectIcons: false,
    interfaceFont: '',
    codeFont: '',
  })
  assert.deepEqual(normalizeAppearanceSettings(undefined), defaultAppearanceSettings())
  assert.equal(
    (normalizeAppearanceSettings({ projectIconColors: false } as never) as unknown as Record<string, unknown>)
      .projectIconColors,
    undefined,
    'a key this build does not know is dropped',
  )
  assert.deepEqual(normalizeAppearanceSettings({ theme: 'sage', windowMaterial: 'glass' }), {
    theme: 'sage',
    systemLightTheme: 'light',
    systemDarkTheme: 'dark',
    windowMaterial: 'glass',
    chatContrast: 100,
    chatWidth: 'comfortable',
    clockFormat: 'system',
    replyStreaming: 'live',
    agentCharacters: true,
    dog: false,
    usageLimits: true,
    chatPills: true,
    composerTrayMinimised: false,
    quietProjectIcons: false,
    interfaceFont: '',
    codeFont: '',
  })
  assert.deepEqual(
    normalizeAppearanceSettings({ theme: 'sage', windowMaterial: 'tinted' }),
    {
      theme: 'sage',
      systemLightTheme: 'light',
      systemDarkTheme: 'dark',
      windowMaterial: 'tinted',
      chatContrast: 100,
      chatWidth: 'comfortable',
      clockFormat: 'system',
      replyStreaming: 'live',
      agentCharacters: true,
      dog: false,
      usageLimits: true,
      chatPills: true,
      composerTrayMinimised: false,
      quietProjectIcons: false,
      interfaceFont: '',
      codeFont: '',
    },
    'tinted is a stored material in its own right',
  )
  assert.deepEqual(
    normalizeAppearanceSettings({ theme: 'sage' }),
    {
      theme: 'sage',
      systemLightTheme: 'light',
      systemDarkTheme: 'dark',
      windowMaterial: 'glass',
      chatContrast: 100,
      chatWidth: 'comfortable',
      clockFormat: 'system',
      replyStreaming: 'live',
      agentCharacters: true,
      dog: false,
      usageLimits: true,
      chatPills: true,
      composerTrayMinimised: false,
      quietProjectIcons: false,
      interfaceFont: '',
      codeFont: '',
    },
    'a persisted appearance predating the material axis hydrates to the glass default',
  )
  assert.equal(
    normalizeAppearanceSettings({ theme: 'sage', replyStreaming: 'paragraph' }).replyStreaming,
    'paragraph',
    'replies a paragraph at a time is kept',
  )
  assert.equal(
    normalizeAppearanceSettings({ theme: 'sage', replyStreaming: 'turn' }).replyStreaming,
    'live',
    'a mode no version wrote falls back to replies as they are written',
  )
  assert.equal(
    normalizeAppearanceSettings({ theme: 'sage', agentCharacters: false }).agentCharacters,
    false,
    'turning the characters off is kept',
  )
  assert.equal(
    normalizeAppearanceSettings({ theme: 'sage', agentCharacters: 'no' }).agentCharacters,
    true,
    'a malformed value falls back to characters on',
  )
  assert.equal(normalizeAppearanceSettings({ theme: 'sage' }).dog, false, 'Dog is off until he is turned on')
  assert.equal(normalizeAppearanceSettings({ theme: 'sage', dog: true }).dog, true, 'turning Dog on is kept')
  assert.equal(
    normalizeAppearanceSettings({ theme: 'sage', usageLimits: false }).usageLimits,
    false,
    'hiding the usage limits is kept',
  )
  assert.equal(
    normalizeAppearanceSettings({ theme: 'sage' }).usageLimits,
    true,
    'a stored appearance without the setting shows them',
  )
  assert.deepEqual(
    normalizeAppearanceSettings({ theme: 'nope', windowMaterial: 'frosted' }),
    defaultAppearanceSettings(),
    'unknown theme and material values both fall back to defaults',
  )

  // --- The first-run card is offered until it is dismissed ---
  {
    const someWorkspace = [{ id: 'w1' } as unknown as Workspace]

    assert.equal(
      normalizeAppSettings(undefined, []).firstRunCliCardDismissed,
      false,
      'a genuinely fresh profile has not dismissed anything',
    )
    // An explicit persisted value always wins, in both directions.
    assert.equal(normalizeAppSettings({ firstRunCliCardDismissed: true }, []).firstRunCliCardDismissed, true)
    assert.equal(
      normalizeAppSettings({ firstRunCliCardDismissed: false }, someWorkspace).firstRunCliCardDismissed,
      false,
      'a user who has not dismissed the card keeps not having dismissed it',
    )

    // Adoption is offered once, and a saved answer is kept.
    assert.equal(normalizeAppSettings(undefined, []).hasAdoptedAgentConfig, false)
    assert.equal(normalizeAppSettings({ hasAdoptedAgentConfig: true }, someWorkspace).hasAdoptedAgentConfig, true)
  }

  // normalizeSelectedCli: hooks-only selectability at READ time — a persisted
  // selection naming a CLI that is not agent-selectable (muse, generic-shell)
  // normalizes to the fallback here, so every picker shows the real default
  // before any spawn instead of a spawn-time silent swap. Unknown ids pass
  // (a user plugin may be eligible; the catalog owns that question).
  assert.equal(normalizeSelectedCli('claude-code'), 'claude-code')
  assert.equal(normalizeSelectedCli('some-user-cli'), 'some-user-cli')
  assert.equal(normalizeSelectedCli('muse'), 'claude-code', 'a non-selectable persisted CLI normalizes to the default')
  assert.equal(normalizeSelectedCli('generic-shell'), 'claude-code')
  assert.equal(normalizeSelectedCli('muse', 'codex'), 'codex', 'the caller fallback wins when eligible')
  assert.equal(
    normalizeSelectedCli('muse', 'generic-shell'),
    'claude-code',
    'an ineligible fallback falls to the stock default',
  )
  assert.equal(normalizeSelectedCli(null), 'claude-code')

  // Sync's own writer. Adding a server is a person wiring something up, and
  // `upsertMcpServer` turns MCP config sync on for them; refreshing a server they
  // already have is not, so pressing Sync on a source must not re-enable a
  // setting they deliberately turned off.
  {
    const server = {
      id: 'context7',
      name: 'Context7',
      transport: 'stdio' as const,
      command: 'npx',
      args: ['-y', '@upstash/context7-mcp'],
      enabled: true,
      clients: ['codex'],
      scope: 'workspace' as const,
      source: 'source' as const,
      sourceRef: { sourceId: 'github:acme/plugins', itemId: 'context7', commitSha: 'b81f77a' },
      riskLevel: 'local-command' as const,
    }
    useWorkspaceStore.setState((state) => {
      state.appSettings.mcp = { ...state.appSettings.mcp!, syncEnabled: false }
    })
    useWorkspaceStore.getState().refreshMcpServersFromSource([server])
    const after = useWorkspaceStore.getState().appSettings.mcp
    assert.equal(after?.syncEnabled, false, 'a refresh leaves MCP config sync exactly as they set it')
    assert.equal(after?.servers.context7?.command, 'npx')
    assert.deepEqual(after?.servers.context7?.sourceRef, server.sourceRef, 'and the provenance survives the write')

    useWorkspaceStore.getState().upsertMcpServer({ ...server, id: 'added-by-hand' })
    assert.equal(
      useWorkspaceStore.getState().appSettings.mcp?.syncEnabled,
      true,
      'while adding one still means "wire this up"',
    )
  }

  // Model-written chat titles. The setting is on by default — the
  // heuristic title is the fallback for a person with this off or with no
  // supported CLI installed, so nothing is lost by starting it on — and the
  // engine choice is a separate axis that survives an off.
  {
    assert.deepEqual(normalizeTextGenerationSettings(undefined), {
      enabled: true,
      engine: null,
      writingStyle: MATCH_REPOSITORY,
    })
    assert.deepEqual(normalizeTextGenerationSettings(null), {
      enabled: true,
      engine: null,
      writingStyle: MATCH_REPOSITORY,
    })
    assert.deepEqual(normalizeTextGenerationSettings({}), {
      enabled: true,
      engine: null,
      writingStyle: MATCH_REPOSITORY,
    })
    assert.deepEqual(
      normalizeTextGenerationSettings({ enabled: false }),
      { enabled: false, engine: null, writingStyle: MATCH_REPOSITORY },
      'an explicit off is kept — only a missing value defaults to on',
    )
    assert.equal(
      normalizeTextGenerationSettings({ enabled: false, engine: { cli: 'codex', model: 'gpt-5.6-luna' } }).enabled,
      false,
    )

    // An engine with no CLI is nothing: a stray level or model without the CLI
    // that would run it cannot name an engine.
    assert.equal(normalizeTextGenerationSettings({ engine: { cli: '   ', model: 'gpt-5.6-luna' } }).engine, null)
    assert.equal(normalizeTextGenerationSettings({ engine: { model: 'gpt-5.6-luna' } as never }).engine, null)
    assert.equal(normalizeTextGenerationSettings({ engine: 'codex' as never }).engine, null)

    // A CLI with an empty model is a real setting: that CLI at its default model.
    assert.deepEqual(normalizeTextGenerationSettings({ engine: { cli: 'codex', model: '' } }).engine, {
      cli: 'codex',
      model: '',
    })

    assert.deepEqual(
      normalizeTextGenerationSettings({
        engine: { cli: '  codex  ', model: '  gpt-5.6-luna  ', reasoning: '  low  ' },
      }).engine,
      { cli: 'codex', model: 'gpt-5.6-luna', reasoning: 'low' },
      'every field is trimmed',
    )

    // Reasoning is optional, and an empty level is absent rather than stored as
    // an empty string — an empty string would be forwarded as a flag with no value.
    assert.deepEqual(
      normalizeTextGenerationSettings({ engine: { cli: 'codex', model: 'gpt-5.6-luna', reasoning: '   ' } }).engine,
      { cli: 'codex', model: 'gpt-5.6-luna' },
    )
    assert.equal(
      'reasoning' in
        (normalizeTextGenerationSettings({ engine: { cli: 'codex', model: 'gpt-5.6-luna', reasoning: '' } }).engine ??
          {}),
      false,
    )

    // And the key is always present after the whole-settings normalizer, so a
    // profile persisted before this shipped reads as "on, nothing chosen".
    assert.deepEqual(defaultAppSettings().textGeneration, {
      enabled: true,
      engine: null,
      writingStyle: MATCH_REPOSITORY,
    })
    assert.deepEqual(normalizeAppSettings(undefined, []).textGeneration, {
      enabled: true,
      engine: null,
      writingStyle: MATCH_REPOSITORY,
    })
    assert.deepEqual(normalizeAppSettings({}, []).textGeneration, {
      enabled: true,
      engine: null,
      writingStyle: MATCH_REPOSITORY,
    })
    assert.deepEqual(
      normalizeAppSettings({ textGeneration: { enabled: false, engine: { cli: 'codex', model: '' } } } as never, [])
        .textGeneration,
      { enabled: false, engine: { cli: 'codex', model: '' }, writingStyle: MATCH_REPOSITORY },
    )

    // --- the two writers -----------------------------------------------------

    const textGeneration = (): ReturnType<typeof defaultAppSettings>['textGeneration'] =>
      useWorkspaceStore.getState().appSettings.textGeneration

    useWorkspaceStore.getState().setTextGenerationEngine({ cli: 'codex', model: '  gpt-5.6-luna  ', reasoning: 'high' })
    assert.deepEqual(textGeneration()?.engine, { cli: 'codex', model: 'gpt-5.6-luna', reasoning: 'high' })

    // Turning titles off must not make them pick their CLI again when they
    // turn it back on.
    useWorkspaceStore.getState().setTextGenerationEnabled(false)
    assert.equal(textGeneration()?.enabled, false)
    assert.deepEqual(textGeneration()?.engine, { cli: 'codex', model: 'gpt-5.6-luna', reasoning: 'high' })
    useWorkspaceStore.getState().setTextGenerationEnabled(true)
    assert.equal(textGeneration()?.enabled, true)
    assert.deepEqual(
      textGeneration()?.engine,
      { cli: 'codex', model: 'gpt-5.6-luna', reasoning: 'high' },
      'the engine survives the round trip through off',
    )

    // The same effort rule as setLastSelectedAgentModel: a level outlives a model
    // change inside the CLI...
    useWorkspaceStore.getState().setTextGenerationEngine({ cli: 'codex', model: 'gpt-5.1-codex-mini' })
    assert.deepEqual(textGeneration()?.engine, { cli: 'codex', model: 'gpt-5.1-codex-mini', reasoning: 'high' })

    // ...and is dropped when the CLI changes, because levels do not carry across.
    useWorkspaceStore.getState().setTextGenerationEngine({ cli: 'claude-code', model: 'claude-haiku-4-5' })
    assert.deepEqual(textGeneration()?.engine, { cli: 'claude-code', model: 'claude-haiku-4-5' })

    // An explicit level always wins over whatever was stored.
    useWorkspaceStore
      .getState()
      .setTextGenerationEngine({ cli: 'claude-code', model: 'claude-haiku-4-5', reasoning: 'low' })
    assert.deepEqual(textGeneration()?.engine, { cli: 'claude-code', model: 'claude-haiku-4-5', reasoning: 'low' })
    useWorkspaceStore
      .getState()
      .setTextGenerationEngine({ cli: 'claude-code', model: 'claude-haiku-4-5', reasoning: 'medium' })
    assert.deepEqual(textGeneration()?.engine, { cli: 'claude-code', model: 'claude-haiku-4-5', reasoning: 'medium' })

    // null is "whichever supported CLI is installed, at its default" — not off.
    useWorkspaceStore.getState().setTextGenerationEngine(null)
    assert.deepEqual(textGeneration(), { enabled: true, engine: null, writingStyle: MATCH_REPOSITORY })
    useWorkspaceStore.getState().setTextGenerationEnabled(false)
    useWorkspaceStore.getState().setTextGenerationEngine(null)
    assert.deepEqual(
      textGeneration(),
      { enabled: false, engine: null, writingStyle: MATCH_REPOSITORY },
      'clearing the engine leaves enabled alone',
    )
    useWorkspaceStore.getState().setTextGenerationEnabled(true)
  }

  // ── The retired Design keys ─────────────────────────────────────────────────
  //
  // The built-in Design kept the project that its door showed and when it last
  // showed each design system in app settings. Design is now an extension, so a
  // settings file that still holds those keys loads as usual and drops them.
  {
    const loaded = normalizeAppSettings(
      {
        designProjectScopePath: '/Users/dev/app',
        designSystemSeen: { 'lib:/work/brand': '2026-09-08T10:00:00.000Z' },
      } as never,
      [],
    )
    assert.equal('designProjectScopePath' in loaded, false)
    assert.equal('designSystemSeen' in loaded, false)
  }

  // ── One colour per project ─────────────────────────────────────────────────
  //
  // `projectColors` holds only the overrides a person chose; the hue itself is
  // hashed from the project's key (utils/projectColor). So the ways it can go
  // wrong are a map that comes back wrong from disk, and a writer that stores
  // something the glyph cannot draw.
  {
    // --- the reader -----------------------------------------------------------

    // A profile that predates the setting has no overrides, not a crash and not a
    // shape the glyph would index into.
    assert.deepEqual(defaultAppSettings().projectColors, {})
    assert.deepEqual(normalizeAppSettings(undefined, []).projectColors, {})
    assert.deepEqual(normalizeAppSettings({}, []).projectColors, {})
    assert.deepEqual(normalizeProjectColors(undefined), {})
    assert.deepEqual(normalizeProjectColors(null), {})
    assert.deepEqual(normalizeProjectColors(120), {})
    assert.deepEqual(normalizeProjectColors([['repo:a', 120]]), {})

    // Every value that is not a whole-degree hue or `'none'` is DROPPED rather
    // than carried into the style the glyph draws with.
    const corrupt = {
      'repo:fraction': 12.5,
      'repo:negative': -1,
      'repo:full-turn': 360,
      'repo:nan': Number.NaN,
      'repo:string-number': '120',
      'repo:null': null,
      'repo:array': [120],
      'repo:object': { hue: 120 },
      '': 120,
      '   ': 'none',
      'repo:kept': 120,
      'repo:zero': 0,
      'repo:declined': 'none',
    }
    const kept = { 'repo:kept': 120, 'repo:zero': 0, 'repo:declined': 'none' }
    assert.deepEqual(normalizeProjectColors(corrupt), kept)
    assert.deepEqual(normalizeAppSettings({ projectColors: corrupt as never }, []).projectColors, kept)

    // A settings file from the 2026-09-09 build stored hue NAMES — first-come
    // picks, indistinguishable from a person's choice. They are dropped, so every
    // one of those projects returns to its hashed hue: the same colour on every
    // machine, which a kept pick never could be (owner, 2026-09-11). A "No
    // colour" from that build is still a choice, and survives.
    assert.deepEqual(
      normalizeAppSettings(
        {
          projectColors: {
            'repo:github.com/acme/builddog': 'blue',
            'folder:/notes': 'teal',
            'repo:logo': 'none',
          } as never,
        },
        [],
      ).projectColors,
      { 'repo:logo': 'none' },
    )

    // The map is NOT pruned against the open workspaces: a person's choice has
    // to survive closing every chat in it.
    assert.deepEqual(normalizeAppSettings({ projectColors: { 'repo:closed': 300 } }, []).projectColors, {
      'repo:closed': 300,
    })

    // --- the writer -----------------------------------------------------------

    const colors = (): Record<string, ProjectColorSetting> => useWorkspaceStore.getState().appSettings.projectColors

    // The person picking a colour writes it through; picking the same one again
    // writes nothing — not an equal object, the same one.
    useWorkspaceStore.getState().setProjectColor('repo:picked', 300)
    assert.equal(colors()['repo:picked'], 300)
    const afterPick = colors()
    useWorkspaceStore.getState().setProjectColor('repo:picked', 300)
    assert.equal(colors(), afterPick, 'the same choice twice is one write')

    // "No colour" is stored as such; null ("Automatic") deletes the entry, which
    // returns the project to its hashed hue rather than to "none".
    useWorkspaceStore.getState().setProjectColor('repo:picked', 'none')
    assert.equal(colors()['repo:picked'], 'none')
    useWorkspaceStore.getState().setProjectColor('repo:picked', null)
    assert.equal(Object.hasOwn(colors(), 'repo:picked'), false, 'null deletes rather than storing none')

    // Nothing the glyph cannot draw gets in through the writer either.
    const beforeJunk = colors()
    useWorkspaceStore.getState().setProjectColor('repo:bad', 360 as never)
    useWorkspaceStore.getState().setProjectColor('repo:bad', 'blue' as never)
    assert.equal(colors(), beforeJunk, 'an out-of-range hue or a legacy name is not written')

    // An empty key is not a project, and deleting one that was never there is not
    // a write.
    const settled = colors()
    useWorkspaceStore.getState().setProjectColor('   ', 120)
    useWorkspaceStore.getState().setProjectColor('repo:never-seen', null)
    assert.equal(colors(), settled)
  }

  console.log('settingsSlice.test.ts: ok')
})

test('a discovered row keeps its firstSeenAt only as a parseable timestamp', () => {
  assert.deepEqual(
    normalizeCliModelCatalogs({
      codex: {
        models: [
          { id: 'gpt-6-astra', firstSeenAt: '2026-09-22T10:00:00.000Z' },
          { id: 'gpt-6-sol', firstSeenAt: 'last tuesday' },
          { id: 'gpt-6-luna', firstSeenAt: 1_790_000_000_000 },
          { id: 'gpt-5.5' },
        ],
        fetchedAt: '2026-09-22T10:00:00.000Z',
        source: 'argv-probe',
      },
    }),
    {
      codex: {
        models: [
          { id: 'gpt-6-astra', firstSeenAt: '2026-09-22T10:00:00.000Z' },
          { id: 'gpt-6-sol' },
          { id: 'gpt-6-luna' },
          { id: 'gpt-5.5' },
        ],
        fetchedAt: '2026-09-22T10:00:00.000Z',
        source: 'argv-probe',
      },
    },
  )
})

test('a remembered model survives a refresh that stops listing it', () => {
  // The CLI's list is the picker's list, but a choice the person already made
  // keeps launching: a CLI may accept an id it does not advertise. Only an
  // explicit removal of their own id forgets it (forgetCliModels, above).
  const store = useWorkspaceStore.getState()
  store.setCliModelCatalog('codex', {
    models: [{ id: 'gpt-5.5' }, { id: 'gpt-5.6' }],
    fetchedAt: '2026-09-21T00:00:00Z',
    source: 'argv-probe',
  })
  store.setLastSelectedAgentModel({ cli: 'codex', model: 'gpt-5.5', reasoning: 'high' })
  store.setCliModelCatalog('codex', {
    models: [{ id: 'gpt-5.6' }],
    fetchedAt: '2026-09-22T00:00:00Z',
    source: 'argv-probe',
  })
  assert.deepEqual(useWorkspaceStore.getState().appSettings.lastSelectedAgentModel, {
    cli: 'codex',
    model: 'gpt-5.5',
    reasoning: 'high',
  })
  store.setLastSelectedAgentModel(null)
  store.setCliModelCatalog('codex', null)
})

test('a stored appearance without the chat settings hydrates to their defaults', () => {
  assert.deepEqual(normalizeAppearanceSettings({ theme: 'light', windowMaterial: 'solid' }), {
    theme: 'light',
    systemLightTheme: 'light',
    systemDarkTheme: 'dark',
    windowMaterial: 'solid',
    chatContrast: 100,
    chatWidth: 'comfortable',
    clockFormat: 'system',
    replyStreaming: 'live',
    agentCharacters: true,
    dog: false,
    usageLimits: true,
    chatPills: true,
    composerTrayMinimised: false,
    quietProjectIcons: false,
    interfaceFont: '',
    codeFont: '',
  })
})

test('chat contrast is clamped to its ramp and snapped to a step', () => {
  const contrast = (value: unknown) => normalizeAppearanceSettings({ chatContrast: value }).chatContrast
  assert.equal(contrast(135), 135)
  assert.equal(contrast(132), 130)
  assert.equal(contrast(10), 85)
  assert.equal(contrast(500), 200)
  assert.equal(contrast(Number.NaN), 100)
  assert.equal(contrast('140'), 100)
})

test('an unknown chat width falls back to comfortable', () => {
  assert.equal(normalizeAppearanceSettings({ chatWidth: 'wide' }).chatWidth, 'wide')
  assert.equal(normalizeAppearanceSettings({ chatWidth: 'narrow' }).chatWidth, 'comfortable')
})

test('a new install opens on the comfortable chat column, and a stored width is kept', () => {
  assert.equal(normalizeAppearanceSettings(undefined).chatWidth, 'comfortable', 'nothing stored is a new install')
  assert.equal(normalizeAppearanceSettings({ chatWidth: 'full' }).chatWidth, 'full', 'a width the person holds stays')
  assert.equal(normalizeAppearanceSettings({ chatWidth: 'wide' }).chatWidth, 'wide')
})

test('the chat appearance setters store normalised values', () => {
  const store = useWorkspaceStore.getState()
  store.setAppearanceChatContrast(163)
  assert.equal(useWorkspaceStore.getState().appSettings.appearance.chatContrast, 165)
  store.setAppearanceChatWidth('comfortable')
  assert.equal(useWorkspaceStore.getState().appSettings.appearance.chatWidth, 'comfortable')
  store.setAppearanceChatContrast(100)
  store.setAppearanceChatWidth('full')
})

test('a stored appearance from before the font settings reads as the bundled faces', () => {
  const appearance = normalizeAppearanceSettings({ theme: 'light', windowMaterial: 'solid', chatWidth: 'wide' })
  assert.equal(appearance.interfaceFont, '')
  assert.equal(appearance.codeFont, '')
})

test('a stored font family is kept, and one that is not a string is the default', () => {
  const appearance = normalizeAppearanceSettings({ interfaceFont: 'IBM Plex Sans', codeFont: 'Fira Code, Menlo' })
  assert.equal(appearance.interfaceFont, 'IBM Plex Sans')
  assert.equal(appearance.codeFont, 'Fira Code, Menlo')
  assert.equal(normalizeAppearanceSettings({ interfaceFont: 42, codeFont: null }).interfaceFont, '')
  assert.equal(normalizeAppearanceSettings({ interfaceFont: 42, codeFont: null }).codeFont, '')
})

test('a stored font family that could break out of CSS is cleaned on the way in', () => {
  assert.equal(
    normalizeAppearanceSettings({ codeFont: 'Fira"; } body { color: red; } /*' }).codeFont,
    'Fira body color: red /*',
  )
  assert.equal(normalizeAppearanceSettings({ interfaceFont: 'x'.repeat(500) }).interfaceFont.length, 200)
})

test('the font setters store cleaned values, and the empty string restores the default', () => {
  const store = useWorkspaceStore.getState()
  const appearance = () => useWorkspaceStore.getState().appSettings.appearance
  store.setAppearanceInterfaceFont('  Source   Sans 3 ')
  assert.equal(appearance().interfaceFont, 'Source Sans 3')
  store.setAppearanceCodeFont('<Iosevka>')
  assert.equal(appearance().codeFont, 'Iosevka')
  store.setAppearanceInterfaceFont('')
  store.setAppearanceCodeFont('')
  assert.equal(appearance().interfaceFont, '')
  assert.equal(appearance().codeFont, '')
})

test('the writing style for drafted commits and pull requests is set one part at a time', () => {
  const store = useWorkspaceStore.getState()
  const style = () => useWorkspaceStore.getState().appSettings.textGeneration.writingStyle
  store.setTextGenerationWritingStyle({ mode: 'custom', instructions: 'Past tense.' })
  assert.deepEqual(style(), { mode: 'custom', instructions: 'Past tense.' })
  // Switching away keeps the guide, so switching back finds it.
  store.setTextGenerationWritingStyle({ mode: 'conventional' })
  assert.deepEqual(style(), { mode: 'conventional', instructions: 'Past tense.' })
  store.setTextGenerationWritingStyle({ mode: 'nonsense' as never, instructions: 'x'.repeat(2_100) })
  assert.equal(style().mode, 'repository', 'an unknown mode is the default')
  assert.equal(style().instructions.length, 2_000, 'an oversized guide is cut to its bound')
  store.setTextGenerationWritingStyle({ instructions: '' })
  assert.deepEqual(style(), MATCH_REPOSITORY)
})

test('a persisted style is read back, and an unreadable one is the default', () => {
  assert.deepEqual(
    normalizeAppSettings({ textGeneration: { writingStyle: { mode: 'custom', instructions: 'Short.' } } } as never, [])
      .textGeneration.writingStyle,
    { mode: 'custom', instructions: 'Short.' },
  )
  assert.deepEqual(
    normalizeAppSettings({ textGeneration: { writingStyle: { mode: 'yaml' } } } as never, []).textGeneration
      .writingStyle,
    MATCH_REPOSITORY,
  )
})

test('a new install queues a message sent mid-turn', () => {
  assert.equal(defaultAppSettings().followUpBehavior, 'queue')
  assert.equal(normalizeAppSettings(undefined, []).followUpBehavior, 'queue')
})

test('a profile from before the follow-up choice keeps queueing, and a stored choice is kept', () => {
  const stored = (followUpBehavior: unknown) =>
    normalizeAppSettings({ followUpBehavior } as unknown as Partial<AppSettings>, []).followUpBehavior
  assert.equal(stored(undefined), 'queue', 'a profile without the key queues, as its Enter always did')
  assert.equal(stored('steer'), 'steer')
  assert.equal(stored('queue'), 'queue')
  assert.equal(stored('interrupt'), 'queue', 'an unknown choice queues rather than steers')
  assert.equal(stored(true), 'queue')
})

test('the follow-up setter stores the choice, and only a steer steers', () => {
  const store = useWorkspaceStore.getState()
  store.setFollowUpBehavior('steer')
  assert.equal(useWorkspaceStore.getState().appSettings.followUpBehavior, 'steer')
  store.setFollowUpBehavior('sometimes' as unknown as 'queue')
  assert.equal(useWorkspaceStore.getState().appSettings.followUpBehavior, 'queue')
})

// `agent` is the agent's summary, which was a tab that docked like a tool.
test('the remembered places of the tool tabs keep only known kinds and places', () => {
  assert.deepEqual(normalizePaneDocks({ files: 'right', terminal: 'beside', agent: 'left', editor: 'center' }), {
    files: 'right',
    terminal: 'beside',
    editor: 'center',
  })
  assert.deepEqual(normalizePaneDocks({ files: 'top', canvas: 'left', git: 3 }), {}, 'unknown places and kinds drop')
  assert.deepEqual(normalizePaneDocks(undefined), {})
  assert.deepEqual(normalizePaneDocks('left'), {})
  assert.deepEqual(defaultAppSettings().paneDocks, {}, 'a new install docks every kind at its default place')
  const stored = normalizeAppSettings({ paneDocks: { git: 'bottom' } } as unknown as Partial<AppSettings>, [])
  assert.deepEqual(stored.paneDocks, { git: 'bottom' })
})

test('the dock setter remembers one kind and leaves the others', () => {
  const store = useWorkspaceStore.getState()
  store.setPaneDock('files', 'right')
  store.setPaneDock('terminal', 'beside')
  assert.equal(useWorkspaceStore.getState().appSettings.paneDocks.files, 'right')
  assert.equal(useWorkspaceStore.getState().appSettings.paneDocks.terminal, 'beside')
})

test('saved layout templates keep only the well-formed ones, and what is wrong inside one drops', () => {
  const chats = { type: 'tabset', chats: true, tools: [] }
  const files = { type: 'tabset', weight: 20, dock: 'left', tools: ['files'] }
  const kept = { id: 'abc123', name: '  Mine  ', layout: { type: 'row', children: [files, chats] } }
  assert.deepEqual(normalizeLayoutTemplates([kept]), [
    { id: 'abc123', name: 'Mine', layout: { type: 'row', children: [files, chats] } },
  ])
  assert.deepEqual(
    normalizeLayoutTemplates([
      { ...kept, id: 'files-left:x' },
      { ...kept, id: '' },
      { ...kept, id: 'blank', name: '   ' },
      { ...kept, id: 'no-chats', layout: { type: 'row', children: [files] } },
      { ...kept, id: 'two-chats', layout: { type: 'row', children: [chats, chats] } },
      { ...kept, id: 'not-a-row', layout: chats },
      'nonsense',
      null,
    ]),
    [],
    'a bad id, no name, no strip for the chats or two of them, and a root that is no row each drop the template',
  )
  assert.deepEqual(
    normalizeLayoutTemplates([
      kept,
      { ...kept, name: 'Again' },
      {
        id: 'inside',
        name: 'Inside',
        layout: {
          type: 'row',
          weight: -4,
          children: [
            { type: 'tabset', dock: 'top', selected: 7, tools: ['files', 'canvas', 'files', 'terminal', 'terminal'] },
            { type: 'tabset', tools: ['document'] },
            { type: 'row', children: [] },
            { ...chats, tools: ['library', 'agent', 'library'] },
          ],
        },
      },
    ]),
    [
      {
        id: 'inside',
        name: 'Inside',
        layout: {
          type: 'row',
          children: [
            { type: 'tabset', tools: ['files', 'terminal', 'terminal'] },
            { type: 'tabset', chats: true, tools: ['library'] },
          ],
        },
      },
      { id: 'abc123', name: 'Mine', layout: { type: 'row', children: [files, chats] } },
    ],
    'they are in order of their names; an id seen already drops; inside, an unknown tool, a second Files or Library, an empty strip or row, a bad weight, place or front tab drop',
  )
  assert.deepEqual(normalizeLayoutTemplates(undefined), [])
  assert.deepEqual(defaultAppSettings().layoutTemplates, [])
  assert.equal(defaultAppSettings().lastLayoutTemplateId, 'conversation-only', 'New chat starts on the conversation')
  const stored = normalizeAppSettings(
    { layoutTemplates: [kept], lastLayoutTemplateId: 42 } as unknown as Partial<AppSettings>,
    [],
  )
  assert.equal(stored.layoutTemplates.length, 1)
  assert.equal(stored.lastLayoutTemplateId, 'conversation-only')
})

test('a saved layout template can be renamed and deleted, and deleting the one New chat starts on picks none', () => {
  const store = useWorkspaceStore.getState()
  const layout = { type: 'row' as const, children: [{ type: 'tabset' as const, chats: true as const, tools: [] }] }
  store.addLayoutTemplate({ id: 'tpl-1', name: 'Mine', layout })
  store.setLastLayoutTemplate('tpl-1')
  store.renameLayoutTemplate('tpl-1', '  Ours ')
  assert.equal(useWorkspaceStore.getState().appSettings.layoutTemplates.find((t) => t.id === 'tpl-1')?.name, 'Ours')
  store.renameLayoutTemplate('tpl-1', '   ')
  assert.equal(
    useWorkspaceStore.getState().appSettings.layoutTemplates.find((t) => t.id === 'tpl-1')?.name,
    'Ours',
    'a blank name is not taken',
  )
  store.deleteLayoutTemplate('tpl-1')
  assert.equal(
    useWorkspaceStore.getState().appSettings.layoutTemplates.some((t) => t.id === 'tpl-1'),
    false,
  )
  assert.equal(useWorkspaceStore.getState().appSettings.lastLayoutTemplateId, 'conversation-only')

  // There is no limit to how many are kept.
  for (let index = 0; index < 60; index += 1)
    store.addLayoutTemplate({ id: `many-${index}`, name: `Many ${index}`, layout })
  assert.equal(
    useWorkspaceStore.getState().appSettings.layoutTemplates.filter((t) => t.id.startsWith('many-')).length,
    60,
  )
  for (let index = 0; index < 60; index += 1) store.deleteLayoutTemplate(`many-${index}`)
})

test('chats with an open pull request are kept from the idle rule unless the person turned it off', () => {
  assert.equal(normalizeAppSettings(undefined, []).keepChatsWithOpenPullRequest, true, 'a new install keeps them')
  assert.equal(
    normalizeAppSettings({ settleOnPullRequestMerge: false } as Partial<AppSettings>, []).keepChatsWithOpenPullRequest,
    true,
    'a profile from before the setting keeps them',
  )
  assert.equal(
    normalizeAppSettings({ keepChatsWithOpenPullRequest: false } as Partial<AppSettings>, [])
      .keepChatsWithOpenPullRequest,
    false,
  )
})

test('the collapsed sidebar shows at the edge unless the person turned it off', () => {
  assert.equal(defaultAppSettings().sidebarHoverReveal, true)
  const stored = (sidebarHoverReveal: unknown) =>
    normalizeAppSettings({ sidebarHoverReveal } as unknown as Partial<AppSettings>, []).sidebarHoverReveal
  assert.equal(stored(undefined), true, 'a profile from before the switch takes the default')
  assert.equal(stored(false), false)
  assert.equal(stored('no'), true, 'only an explicit false turns it off')
  const store = useWorkspaceStore.getState()
  store.setSidebarHoverReveal(false)
  assert.equal(useWorkspaceStore.getState().appSettings.sidebarHoverReveal, false)
  store.setSidebarHoverReveal(true)
  assert.equal(useWorkspaceStore.getState().appSettings.sidebarHoverReveal, true)
})

test('a project icon is stored by folder, validated, and null returns it to detection', () => {
  const icons = () => useWorkspaceStore.getState().appSettings.projectIcons ?? {}
  const { setProjectIcon } = useWorkspaceStore.getState()

  setProjectIcon('/Users/dev/app/', { kind: 'monogram', text: 'MA', hue: 255 })
  const key = Object.keys(icons()).find((k) => icons()[k].kind === 'monogram')
  assert.ok(key, 'the monogram was stored')
  // Keyed by the normalised folder, so a trailing slash is the same project.
  setProjectIcon('/Users/dev/app', { kind: 'file', path: '/Users/dev/art/mark.svg' })
  assert.deepEqual(icons()[key], { kind: 'file', path: '/Users/dev/art/mark.svg' })

  const before = icons()
  setProjectIcon('/Users/dev/app', { kind: 'monogram', text: 'abc', hue: 255 } as never)
  setProjectIcon('   ', { kind: 'monogram', text: 'X', hue: 25 })
  assert.equal(icons(), before, 'a malformed icon or an empty folder is not written')

  setProjectIcon('/Users/dev/app', null)
  assert.equal(Object.hasOwn(icons(), key), false)
})

// Settings and Usage are pages, not pop-ups (owner, 2026-12-03).
function pageCarrier() {
  const carrier = {
    workspaces: [] as Workspace[],
    appSettings: defaultAppSettings(),
    settingsOverlay: { initialTab: null, checkForUpdatesRequestId: null } as SettingsOverlayState,
    extensionsPage: { filter: 'all' as const, query: '' },
    activeGlobalSurface: null as string | null,
    activeModalSurface: null as string | null,
    activeModalSurfaceWorkspaceId: null as string | null,
    chatListView: 'all' as ChatListView,
    sidebarShows: 'both' as SidebarShows,
    chatRowLayout: DEFAULT_CHAT_ROW_LAYOUT,
    sidebarCollapsed: false,
    sidebarWidth: 280,
    openFilesInExternalWindow: true,
    diffOpensInWindow: true,
    diffView: 'side-by-side' as DiffViewMode,
    checkCliVersions: true,
    checkCliVersionsChosen: false,
    agentConfigAdoptionResult: null,
  }
  let writes = 0
  const slice = createSettingsSlice((mutator) => {
    writes += 1
    mutator(carrier)
  })
  return { carrier, slice, writes: () => writes }
}

test('Settings opens as a page on the section its opener names, and keeps the section the person picks', () => {
  const { carrier, slice } = pageCarrier()
  slice.openSettingsOverlay({ initialTab: 'agents' })
  assert.equal(carrier.activeGlobalSurface, SETTINGS_SURFACE_ID)
  assert.equal(carrier.settingsOverlay.initialTab, 'agents', 'a deep link lands on its section')
  slice.setSettingsSection('appearance')
  assert.equal(carrier.settingsOverlay.initialTab, 'appearance', 'the section picked is written back for history')
  assert.equal(carrier.activeGlobalSurface, SETTINGS_SURFACE_ID, 'picking a section keeps the page open')
})

test('the page and its section are written in one change', () => {
  const { carrier, slice, writes } = pageCarrier()
  carrier.activeGlobalSurface = 'design'
  const before = writes()
  slice.openSettingsOverlay({ initialTab: 'remote' })
  assert.equal(writes() - before, 1, 'one store change, so no render shows the page on another section')
  assert.equal(carrier.activeGlobalSurface, SETTINGS_SURFACE_ID)
  assert.equal(carrier.settingsOverlay.initialTab, 'remote')
})

test('switching an MCP server off leaves sync as it was, and switching one on turns sync back on', () => {
  const { carrier, slice } = pageCarrier()
  carrier.appSettings.mcp = {
    ...carrier.appSettings.mcp,
    syncEnabled: false,
    servers: {
      playwright: {
        id: 'playwright',
        name: 'Playwright',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        clients: ['claude'],
        scope: 'user',
        source: 'custom',
        riskLevel: 'local-command',
      },
    },
  }
  slice.setMcpServerEnabled('playwright', false)
  assert.equal(carrier.appSettings.mcp?.servers.playwright?.enabled, false)
  assert.equal(carrier.appSettings.mcp?.syncEnabled, false, 'switching one off is not asking for sync again')
  slice.setMcpServerEnabled('playwright', true)
  assert.equal(carrier.appSettings.mcp?.servers.playwright?.enabled, true)
  assert.equal(carrier.appSettings.mcp?.syncEnabled, true, 'with sync off no launch would get the server')
  slice.setMcpServerEnabled('nobody', true)
  assert.deepEqual(Object.keys(carrier.appSettings.mcp?.servers ?? {}), ['playwright'], 'an unknown id adds nothing')
})

test('a plain open of Settings starts on General, with nothing left from an earlier request', () => {
  const { carrier, slice } = pageCarrier()
  slice.openSettingsOverlay({ initialTab: 'agents', checkForUpdates: true, agentsMachine: 'local' })
  carrier.activeGlobalSurface = null // left by opening a chat, not by closing the page
  slice.openGlobalSurface(SETTINGS_SURFACE_ID)
  assert.deepEqual(carrier.settingsOverlay, { initialTab: null, checkForUpdatesRequestId: null })
  // Opening it again while it shows (the rail glyph, the shortcut) keeps the
  // section the person is on; a deep link still moves it.
  slice.setSettingsSection('remote')
  slice.openGlobalSurface(SETTINGS_SURFACE_ID)
  assert.equal(carrier.settingsOverlay.initialTab, 'remote')
  slice.openSettingsOverlay()
  assert.equal(carrier.settingsOverlay.initialTab, 'remote', 'the glyph on an open page keeps its section')
  slice.openSettingsOverlay({ initialTab: 'agents' })
  assert.equal(carrier.settingsOverlay.initialTab, 'agents')
})

test('a modal request for Settings or Usage opens the page', () => {
  const { carrier, slice } = pageCarrier()
  slice.openModalSurface('usage')
  assert.equal(carrier.activeGlobalSurface, USAGE_SURFACE_ID, 'Usage is a page')
  assert.equal(carrier.activeModalSurface, null, 'and no pop-up opens')
  slice.openModalSurface('settings')
  assert.equal(carrier.activeGlobalSurface, SETTINGS_SURFACE_ID)
  assert.equal(carrier.activeModalSurface, null)
})

test('using the switch for CLI version checks records that the person chose', () => {
  const { carrier, slice } = pageCarrier()
  slice.setCheckCliVersions(true)
  assert.equal(carrier.checkCliVersions, true)
  assert.equal(carrier.checkCliVersionsChosen, true)
})
