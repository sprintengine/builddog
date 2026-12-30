import assert from 'node:assert/strict'

import type { AgentState, LayoutTemplate, Workspace } from '../../../shared/workspace'
import type { WorkspaceBackupPayload } from '../../../shared/electron-api'
import { defaultAgent } from './slices/agentsSlice'
import { normalizeWorkspaceForRegistry } from '../../../shared/workspace-registry'
import { workspaceProjectRoot } from '../utils/workspaceWorktree'
import { test } from 'vitest'
import type { IJsonModel } from 'flexlayout-react'
import { applyWorkspaceSyncEvent } from '../../../shared/workspace-sync'
import { ownChatKey, ownChatView } from '../../../shared/chat-views.test-helper'
import { splitRecordArrangement } from '../../../shared/chat-views'
import { WORKSPACE_STORE_VERSION as CURRENT_STORE_VERSION } from './slices/persistenceSlice'
import { chatViewOfWorkspace, windowChatView } from './windowChatViews'

test('workspaceStore.persistence', async () => {
  type RegistryRecord = {
    state: {
      workspaces: Workspace[]
      activeWorkspaceId: string | null
      workspaceWindows?: import('../../../shared/workspace').WorkspaceWindowState[]
      primaryWorkspaceWindowId?: string
      workspaceRegistryEmptyState: { reason: 'user_removed_all'; updatedAt: string } | null
    }
    version: number
  }

  type SettingsRecord = {
    state: {
      appSettings?: unknown
      sidebarCollapsed?: boolean
      sidebarWidth?: number
      diffOpensInWindow?: boolean
    }
    version: number
  }

  type BackupPair = {
    registry: string
    settings: string
  }

  const persistedWorkspace = {
    id: 'ws-retained',
    name: 'Retained Workspace',
    folderPath: '/Users/example/project',
    agents: {
      'agent-1': {
        id: 'agent-1',
        name: 'Test Agent',
        kind: 'general',
        status: 'idle',
        streamBuffer: '',
        cliSessionId: undefined,
        cliStartRequested: false,
        cliHasLaunched: false,
        cliResumeAvailable: false,
        cliRestartNonce: 0,
        cliOnboardingPromptSent: false,
      },
    },
  } as unknown as Workspace

  // The settings key this window wrote, and the registry key an older build
  // left: the settings are read; the old registry never is (main's is the one).
  const stored: Record<string, string> = {
    'builddog.workspaceStorageLiveSync': '1',
    'builddog-app-settings': JSON.stringify({
      state: { appSettings: {}, sidebarCollapsed: true },
      version: CURRENT_STORE_VERSION,
    }),
    'builddog-workspaces': JSON.stringify({
      state: { workspaces: [persistedWorkspace], activeWorkspaceId: persistedWorkspace.id },
      version: 44,
    }),
  }

  const localStorageMock = {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value
    },
    removeItem: (key: string) => {
      delete stored[key]
    },
  }

  type StorageListener = (event: { key: string | null; newValue: string | null }) => void
  const storageListeners: StorageListener[] = []

  type WorkspaceBackupApi = {
    workspaceBackupRead: () => Promise<
      | { ok: true; payload: WorkspaceBackupPayload }
      | { ok: false; reason: 'missing' | 'unreadable' | 'parse_error'; message?: string }
    >
    workspaceBackupWrite: (payload: WorkspaceBackupPayload) => Promise<{ ok: boolean; message?: string }>
  }
  type WorkspaceBackupReadResult = Awaited<ReturnType<WorkspaceBackupApi['workspaceBackupRead']>>

  const backupWriteCalls: WorkspaceBackupPayload[] = []
  let backupReadResponse: WorkspaceBackupReadResult = {
    ok: false,
    reason: 'missing',
  }
  let backupReadDeferred: Promise<WorkspaceBackupReadResult> | null = null

  const workspaceBackupApi: WorkspaceBackupApi = {
    workspaceBackupRead: async () => backupReadDeferred ?? backupReadResponse,
    workspaceBackupWrite: async (payload) => {
      backupWriteCalls.push(payload)
      return { ok: true }
    },
  }

  type DiagnosticEntry = { message: string; payload: unknown }
  const diagnosticLog: DiagnosticEntry[] = []
  const originalInfo = console.info.bind(console)
  console.info = ((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0] === '[workspaceStore] hydration') {
      diagnosticLog.push({ message: args[0], payload: args[1] })
    }
    originalInfo(...(args as Parameters<typeof originalInfo>))
  }) as typeof console.info

  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { href: 'http://localhost/?windowId=primary' },
      localStorage: localStorageMock,
      api: workspaceBackupApi,
      addEventListener: (type: string, listener: StorageListener) => {
        if (type === 'storage') storageListeners.push(listener)
      },
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    configurable: true,
  })

  // Both loaded AFTER the window/localStorage doubles above. Neither may be a
  // static import: an ESM static import is hoisted above everything here, so the
  // store would be created against a window that does not exist yet and would
  // hydrate from nothing.
  const {
    useWorkspaceStore,
    __workspaceStoreBackupRecoveryPromise,
    __workspaceStoreRunBackupRecoveryForTests,
    flushWorkspaceSettingsWrite,
  } = await import('./workspaceStore')

  await __workspaceStoreBackupRecoveryPromise

  // ── CASE 1 ──────────────────────────────────────────────────────────────────
  // A cold load reads this window's settings and none of the old registry key:
  // no chat of an older build comes back into the window.
  assert.equal(useWorkspaceStore.getState().sidebarCollapsed, true, 'the settings key is read')
  assert.equal(diagnosticLog.length, 1, 'exactly one hydration diagnostic per cold-load')
  assert.equal(
    (diagnosticLog[0].payload as { hydratedWorkspaceCount: number }).hydratedWorkspaceCount,
    0,
    'the old registry key is never read into the store',
  )
  assert.deepEqual(useWorkspaceStore.getState().chatViews, [])
  // The chat as main's registry would bring it, for the cases below.
  useWorkspaceStore.setState({ workspaces: [persistedWorkspace] })

  // The registry key is FROZEN: main owns the registry, so a workspace
  // mutation no longer rewrites builddog-workspaces. The key keeps its last
  // written value for one release as the rollback artifact, and the release after
  // this deletes it.
  const frozenRegistryRaw = stored['builddog-workspaces']
  useWorkspaceStore.getState().renameWorkspace(persistedWorkspace.id, 'Retained Workspace')
  await new Promise<void>((resolve) => setTimeout(resolve, 50))
  assert.equal(
    stored['builddog-workspaces'],
    frozenRegistryRaw,
    'a workspace rename does not write the legacy registry key: main persists the registry now',
  )
  assert.equal(
    useWorkspaceStore.getState().workspaces[0]?.name,
    'Retained Workspace',
    'the rename still lands in memory and is asked of main through the sync bus',
  )

  // ── CASE 2 ──────────────────────────────────────────────────────────────────
  // The split still holds, in the direction that is left: the renderer owns the
  // SETTINGS key and still writes it, while the registry key is never written at
  // all. Both halves are asserted, because "nothing is written" would also be
  // satisfied by a persistence layer that had stopped working entirely.
  const settingsRawBefore = stored['builddog-app-settings']
  useWorkspaceStore.getState().setSidebarCollapsed(false)
  assert.equal(
    stored['builddog-app-settings'],
    settingsRawBefore,
    'the settings write is coalesced: nothing is serialized in the store write itself',
  )
  flushWorkspaceSettingsWrite()
  assert.notEqual(
    stored['builddog-app-settings'],
    settingsRawBefore,
    'a settings change still writes the app-settings key: the renderer owns settings',
  )
  assert.equal(stored['builddog-workspaces'], frozenRegistryRaw, 'and it still does not touch the frozen registry key')

  // Pre-seed an agent into the live store so reconcileWorkspaceAgentLaunchFlags
  // has something real to mutate. Durable resume fields (cliStartRequested,
  // cliHasLaunched, cliSessionId, cliResumeAvailable) must reach the registry so
  // app restart can resume the same agent tab/conversation. cliRestartNonce is
  // still transient and is stripped by normalizeWorkspaceForRegistry.
  useWorkspaceStore.setState((current) => ({
    ...current,
    workspaces: current.workspaces.map((ws) => {
      const agent = ws.agents['agent-1'] as AgentState
      return {
        ...ws,
        agents: {
          ...ws.agents,
          'agent-1': {
            ...agent,
            cliStartRequested: true,
            cliHasLaunched: true,
            cliSessionId: 'session-stale',
            cliResumeAvailable: true,
            cliRestartNonce: 7,
          },
        },
      }
    }),
  }))
  const registryRawBefore = stored['builddog-workspaces']
  // Durable resume identity is main's to persist now, so it is asserted against
  // the normalized record main receives rather than the frozen localStorage key:
  // cliSessionId survives and cliRestartNonce does not.
  const durableAgent = normalizeWorkspaceForRegistry(useWorkspaceStore.getState().workspaces[0]!).agents['agent-1'] as
    Partial<AgentState> | undefined
  assert.equal(durableAgent?.cliStartRequested, true)
  assert.equal(durableAgent?.cliHasLaunched, true)
  assert.equal(durableAgent?.cliSessionId, 'session-stale')
  assert.equal(durableAgent?.cliResumeAvailable, true)
  assert.equal(durableAgent?.cliRestartNonce, 0)

  const startupWriteSurfaces: Array<{ label: string; mutate: () => void }> = [
    {
      label: 'setSidebarCollapsed',
      mutate: () => useWorkspaceStore.getState().setSidebarCollapsed(false),
    },
  ]

  for (const surface of startupWriteSurfaces) {
    surface.mutate()
    assert.equal(
      stored['builddog-workspaces'],
      registryRawBefore,
      `${surface.label} must NOT touch the builddog-workspaces key (by-construction guarantee)`,
    )
  }

  useWorkspaceStore.getState().reconcileWorkspaceAgentLaunchFlags([])

  // Sanity: reconciliation preserves resumable launched agents. This is the
  // durable app-restart contract for Claude's stable session id and Codex's
  // `codex resume` path.
  const liveAgentAfter = useWorkspaceStore.getState().workspaces[0]?.agents['agent-1'] as
    | {
        cliStartRequested: boolean
        cliHasLaunched: boolean
        cliSessionId: string | undefined
        cliResumeAvailable: boolean
      }
    | undefined
  assert.ok(liveAgentAfter, 'agent-1 should still be in the live store')
  assert.equal(liveAgentAfter!.cliStartRequested, true, 'reconciliation preserved cliStartRequested in memory')
  assert.equal(liveAgentAfter!.cliHasLaunched, true, 'reconciliation preserved cliHasLaunched in memory')
  assert.equal(liveAgentAfter!.cliSessionId, 'session-stale', 'reconciliation preserved cliSessionId in memory')
  assert.equal(liveAgentAfter!.cliResumeAvailable, true, 'reconciliation preserved cliResumeAvailable in memory')

  const durableAgentAfterReconcile = normalizeWorkspaceForRegistry(useWorkspaceStore.getState().workspaces[0]!).agents[
    'agent-1'
  ] as Partial<AgentState> | undefined
  assert.equal(durableAgentAfterReconcile?.cliStartRequested, true)
  assert.equal(durableAgentAfterReconcile?.cliHasLaunched, true)
  assert.equal(durableAgentAfterReconcile?.cliSessionId, 'session-stale')
  assert.equal(durableAgentAfterReconcile?.cliResumeAvailable, true)

  // ── CASE 2b (retired) ───────────────────────────────────────────────────────
  // The cross-window `storage`-event import this case covered is deleted:
  // it was the rollback path for a localStorage registry that no
  // longer exists. Cross-window reconciliation is now main's, and its cases are
  // asserted end-to-end in `src/main/workspace-registry-reconciliation.test.ts`.

  // ── CASE 3 ──────────────────────────────────────────────────────────────────
  // The backup of this window's settings is refreshed when they change,
  // coalesced on a one-second timer.
  await new Promise<void>((resolve) => setTimeout(resolve, 1100))
  assert.ok(backupWriteCalls.length > 0, 'a settings change refreshes the backup')
  const lastBackup = backupWriteCalls[backupWriteCalls.length - 1]
  assert.equal(typeof lastBackup.data, 'object', 'backup payload is the settings envelope')
  // Only the settings: the workspace list is the server's, in its database,
  // never copied into the backup (`src/main/workspace-backup.test.ts`).
  const lastBackupData = lastBackup.data as { registry?: unknown; settings: string }
  assert.equal('registry' in lastBackupData, false, 'the window does not serialize the registry into the backup')
  const lastBackupSettings = JSON.parse(lastBackupData.settings) as SettingsRecord
  assert.ok(lastBackupSettings.state.appSettings, 'backup settings envelope carries appSettings')
  assert.equal(
    (lastBackupSettings.state as unknown as { workspaces?: unknown }).workspaces,
    undefined,
    'backup settings envelope does not carry workspaces',
  )

  // A store write that leaves every persisted settings field alone writes
  // nothing and schedules nothing: the reference check is the whole cost.
  const settingsRawBeforeNoop = stored['builddog-app-settings']
  const backupCallsBeforeNoop = backupWriteCalls.length
  let settingsWrites = 0
  const countingSetItem = localStorageMock.setItem
  localStorageMock.setItem = (key: string, value: string) => {
    if (key === 'builddog-app-settings') settingsWrites += 1
    countingSetItem(key, value)
  }
  for (let i = 0; i < 5; i += 1) useWorkspaceStore.setState({})
  flushWorkspaceSettingsWrite()
  await new Promise<void>((resolve) => setTimeout(resolve, 1100))
  localStorageMock.setItem = countingSetItem
  assert.equal(settingsWrites, 0, 'a no-op store write does not touch the settings key')
  assert.equal(stored['builddog-app-settings'], settingsRawBeforeNoop)
  assert.equal(backupWriteCalls.length, backupCallsBeforeNoop, 'a no-op store write does not refresh the backup')

  // Several settings changes in a burst reach localStorage as one write
  // carrying the last value, and survive a reload through the same key.
  useWorkspaceStore.getState().setSidebarCollapsed(true)
  useWorkspaceStore.getState().setSidebarCollapsed(false)
  useWorkspaceStore.getState().setSidebarCollapsed(true)
  localStorageMock.setItem = (key: string, value: string) => {
    if (key === 'builddog-app-settings') settingsWrites += 1
    countingSetItem(key, value)
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 350))
  localStorageMock.setItem = countingSetItem
  assert.equal(settingsWrites, 1, 'a burst of settings changes is one localStorage write')
  assert.equal(
    (JSON.parse(stored['builddog-app-settings']) as SettingsRecord).state.sidebarCollapsed,
    true,
    'and it carries the last value',
  )

  // ── CASE 4 ──────────────────────────────────────────────────────────────────
  // Explicit clear-all: removeWorkspace on the last workspace sets the
  // workspaceRegistryEmptyState record. That record is the ONE signal that tells
  // main's hydration an empty registry is intent rather than a fault — without
  // it, hydration refuses to seed and retries on the next boot. It is asserted in
  // memory now, because the frozen registry key is no longer written.
  const backupCallsBeforeClear = backupWriteCalls.length
  const frozenBeforeClear = stored['builddog-workspaces']
  useWorkspaceStore.getState().removeWorkspace(persistedWorkspace.id)
  await new Promise<void>((resolve) => setTimeout(resolve, 350))

  const afterClear = useWorkspaceStore.getState()
  assert.equal(afterClear.workspaces.length, 0)
  assert.equal(afterClear.activeChat, null)
  assert.deepEqual(afterClear.chatViews, [], 'the removed chat’s view goes with it')
  assert.ok(afterClear.workspaceRegistryEmptyState, 'explicit empty intent record was recorded')
  assert.equal(afterClear.workspaceRegistryEmptyState!.reason, 'user_removed_all')
  assert.ok(
    typeof afterClear.workspaceRegistryEmptyState!.updatedAt === 'string' &&
      afterClear.workspaceRegistryEmptyState!.updatedAt.length > 0,
    'updatedAt timestamp present',
  )
  assert.equal(
    stored['builddog-workspaces'],
    frozenBeforeClear,
    'removing the last workspace does not write the frozen registry key',
  )
  assert.ok(backupWriteCalls.length >= backupCallsBeforeClear)

  // ── CASE 4b ─────────────────────────────────────────────────────────────────
  // forgetFolder is the second explicit removal path that can leave workspaces=[].
  // It must record the same intent record as removeWorkspace and must not be
  // resurrected by recovery on reload.
  useWorkspaceStore.setState({
    workspaces: [persistedWorkspace],
    chatViews: [windowChatView(ownChatView(persistedWorkspace.id))],
    activeChat: ownChatKey(persistedWorkspace.id),
    workspaceRegistryEmptyState: null,
  })
  await new Promise<void>((resolve) => setTimeout(resolve, 50))
  useWorkspaceStore.getState().forgetFolder(persistedWorkspace.folderPath!, [persistedWorkspace.id])
  await new Promise<void>((resolve) => setTimeout(resolve, 50))

  const afterForget = useWorkspaceStore.getState()
  assert.equal(afterForget.workspaces.length, 0)
  assert.ok(afterForget.workspaceRegistryEmptyState, 'forgetFolder on the last workspace records the intent record too')
  assert.equal(afterForget.workspaceRegistryEmptyState!.reason, 'user_removed_all')

  // Reload simulation with the forgetFolder intent on disk: the recovery
  // short-circuit must honor it just like the removeWorkspace path.
  diagnosticLog.length = 0
  backupReadResponse = {
    ok: true,
    payload: {
      version: 46,
      writtenAt: new Date().toISOString(),
      data: JSON.stringify({
        state: {
          workspaces: [persistedWorkspace],
          activeWorkspaceId: persistedWorkspace.id,
          workspaceRegistryEmptyState: null,
        },
        version: 46,
      } satisfies RegistryRecord),
    },
  }
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [],
    activeChat: null,
    workspaceRegistryEmptyState: afterForget.workspaceRegistryEmptyState,
  })
  await __workspaceStoreRunBackupRecoveryForTests()
  assert.equal(
    useWorkspaceStore.getState().workspaces.length,
    0,
    'forgetFolder intent survives reload — backup cannot resurrect',
  )
  assert.ok(
    useWorkspaceStore.getState().workspaceRegistryEmptyState,
    'forgetFolder intent record retained after reload',
  )

  // ── CASE 5 ──────────────────────────────────────────────────────────────────
  // Intentional-empty registry survives a simulated reload. The recovery
  // function sees workspaces=[] AND a non-null emptyState record, and the
  // backup never supplies the workspace list, so it stays a no-op.
  diagnosticLog.length = 0
  backupReadResponse = {
    ok: true,
    payload: {
      version: 46,
      writtenAt: new Date().toISOString(),
      data: JSON.stringify({
        state: {
          workspaces: [persistedWorkspace],
          activeWorkspaceId: persistedWorkspace.id,
          workspaceRegistryEmptyState: null,
        },
        version: 46,
      } satisfies RegistryRecord),
    },
  }
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [],
    activeChat: null,
    workspaceRegistryEmptyState: { reason: 'user_removed_all', updatedAt: new Date().toISOString() },
  })
  await __workspaceStoreRunBackupRecoveryForTests()
  assert.equal(useWorkspaceStore.getState().workspaces.length, 0, 'intentional empty is not resurrected from backup')
  assert.ok(useWorkspaceStore.getState().workspaceRegistryEmptyState, 'intent record retained')
  assert.equal(diagnosticLog.length, 1, 'exactly one diagnostic on the simulated reload')
  const intentDiag = diagnosticLog[0].payload as { storageSource: string }
  assert.ok(intentDiag.storageSource === 'fresh' || intentDiag.storageSource === 'localStorage')

  // ── CASE 6 ──────────────────────────────────────────────────────────────────
  // This window's storage was lost: its settings come back from the backup,
  // its workspace list does not (that is the server's, mirrored from it). A
  // backup an older build wrote as a { registry, settings } pair gives its
  // settings half only. One final diagnostic, storageSource='backup'.
  diagnosticLog.length = 0
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [],
    activeChat: null,
    workspaceRegistryEmptyState: null,
    sidebarCollapsed: false,
    appSettings: {
      ...useWorkspaceStore.getState().appSettings,
      projectKnowledgeRoots: {},
      recentWorkspaceFolders: [],
    },
  })
  stored['builddog-workspaces'] = 'unreadable garbage {{{'
  delete stored['builddog-app-settings']
  const backupSettings = JSON.stringify({
    state: {
      appSettings: {
        ...useWorkspaceStore.getState().appSettings,
        projectKnowledgeRoots: { '/Users/example/recovered': 'knowledge' },
        recentWorkspaceFolders: ['/Users/example/recovered'],
      },
      sidebarCollapsed: true,
      sidebarWidth: 333,
      diffOpensInWindow: !useWorkspaceStore.getState().diffOpensInWindow,
    },
    version: 46,
  } satisfies SettingsRecord)
  const diffOpenedInWindow = useWorkspaceStore.getState().diffOpensInWindow
  backupReadResponse = {
    ok: true,
    payload: {
      version: 46,
      writtenAt: new Date().toISOString(),
      data: {
        registry: JSON.stringify({
          state: {
            workspaces: [
              {
                id: 'ws-from-backup',
                name: 'Recovered',
                folderPath: '/Users/example/recovered',
                agents: {},
              } as Workspace,
            ],
            activeWorkspaceId: 'ws-from-backup',
            workspaceRegistryEmptyState: null,
          },
          version: 46,
        } satisfies RegistryRecord),
        settings: backupSettings,
      } satisfies BackupPair,
    },
  }
  await __workspaceStoreRunBackupRecoveryForTests()

  const recoveredState = useWorkspaceStore.getState()
  assert.equal(recoveredState.workspaces.length, 0, 'the workspace list is never taken from the backup')
  // Knowledge roots are one of the launch settings main owns: recovery leaves
  // the window's copy of main's record alone.
  assert.deepEqual(recoveredState.appSettings.projectKnowledgeRoots, {})
  assert.deepEqual(recoveredState.appSettings.recentWorkspaceFolders, ['/Users/example/recovered'])
  assert.equal(recoveredState.sidebarCollapsed, true, 'recovery restores sidebarCollapsed')
  // Every stored setting comes back, or the next change would write this
  // window's defaults over the ones just recovered.
  assert.equal(recoveredState.sidebarWidth, 333)
  assert.equal(recoveredState.diffOpensInWindow, !diffOpenedInWindow)
  assert.equal(stored['builddog-app-settings'], backupSettings, 'the settings key is written back')
  assert.equal(diagnosticLog.length, 1)
  assert.equal((diagnosticLog[0].payload as { storageSource: string }).storageSource, 'backup')

  // With the settings key there, the backup is not read again.
  diagnosticLog.length = 0
  useWorkspaceStore.setState({ sidebarCollapsed: false })
  await __workspaceStoreRunBackupRecoveryForTests()
  assert.equal(useWorkspaceStore.getState().sidebarCollapsed, false, 'present settings are not replaced')

  // ── CASE 7 ──────────────────────────────────────────────────────────────────
  // The app changes settings of its own while it starts, such as the modules
  // it turns on. A change made while the backup is being read keeps its value,
  // everything else comes back, and nothing is saved until then: a save would
  // put this window's defaults where the person's settings belong.
  diagnosticLog.length = 0
  delete stored['builddog-app-settings']
  let resolveBackupRead!: (value: WorkspaceBackupReadResult) => void
  backupReadDeferred = new Promise<WorkspaceBackupReadResult>((resolve) => {
    resolveBackupRead = resolve
  })
  useWorkspaceStore.setState((state) => ({
    sidebarWidth: 280,
    appSettings: { ...state.appSettings, firstRunSetupDone: false, modules: {} },
  }))
  const inFlightRecovery = __workspaceStoreRunBackupRecoveryForTests()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  useWorkspaceStore.getState().setSidebarCollapsed(true)
  useWorkspaceStore.setState((state) => ({
    appSettings: { ...state.appSettings, modules: { 'agent-runtime': true } },
  }))
  flushWorkspaceSettingsWrite()
  assert.equal(stored['builddog-app-settings'], undefined, 'nothing is saved while the backup is being read')
  resolveBackupRead({
    ok: true,
    payload: {
      version: 46,
      writtenAt: new Date().toISOString(),
      data: {
        settings: JSON.stringify({
          state: {
            sidebarCollapsed: false,
            sidebarWidth: 333,
            appSettings: { firstRunSetupDone: true, modules: { 'scheduled-agents': false } },
          },
          version: 46,
        }),
      },
    },
  })
  await inFlightRecovery
  backupReadDeferred = null
  const afterSlowRead = useWorkspaceStore.getState()
  assert.equal(afterSlowRead.sidebarCollapsed, true, 'the newer change stands')
  assert.equal(afterSlowRead.sidebarWidth, 333, 'the other settings come back')
  assert.equal(afterSlowRead.appSettings.firstRunSetupDone, true, 'setup is not shown again')
  assert.deepEqual(afterSlowRead.appSettings.modules, { 'scheduled-agents': false, 'agent-runtime': true })
  assert.equal((diagnosticLog[0]?.payload as { storageSource: string }).storageSource, 'backup')
  flushWorkspaceSettingsWrite()
  const settingsAfterRead = stored['builddog-app-settings']
  const savedAfterRead = JSON.parse(settingsAfterRead).state
  assert.equal(savedAfterRead.sidebarCollapsed, true, 'the change is saved with the settings that came back')
  assert.equal(savedAfterRead.sidebarWidth, 333)

  // ── CASE 8 ──────────────────────────────────────────────────────────────────
  // A backup with no settings half (the bare registry envelope of a much older
  // build) restores nothing.
  diagnosticLog.length = 0
  delete stored['builddog-app-settings']
  useWorkspaceStore.setState({ sidebarCollapsed: false })
  backupReadResponse = {
    ok: true,
    payload: {
      version: 44,
      writtenAt: '2026-05-18T10:00:00.000Z',
      data: JSON.stringify({
        state: {
          workspaces: [{ id: 'ws-old', name: 'old', folderPath: '/Users/dev/old', agents: {} } as Workspace],
          appSettings: { recentWorkspaceFolders: ['/Users/dev/old'] },
          sidebarCollapsed: true,
        },
        version: 44,
      }),
    },
  }
  await __workspaceStoreRunBackupRecoveryForTests()
  assert.equal(useWorkspaceStore.getState().workspaces.length, 0)
  assert.equal(useWorkspaceStore.getState().sidebarCollapsed, false)
  assert.equal(stored['builddog-app-settings'], undefined)
  assert.equal((diagnosticLog[0]?.payload as { storageSource: string }).storageSource, 'fresh')

  // The cases below work on a workspace, as the server's snapshot would have given this window, and on stored settings.
  stored['builddog-app-settings'] = settingsAfterRead
  useWorkspaceStore.setState({
    workspaces: [persistedWorkspace],
    chatViews: [windowChatView(ownChatView(persistedWorkspace.id))],
    activeChat: ownChatKey(persistedWorkspace.id),
    workspaceRegistryEmptyState: null,
  })
  const raceTemplate: LayoutTemplate = {
    id: 'race-template',
    name: 'Race',
    description: 'Race test template',
    layout: { global: {}, borders: [], layout: { type: 'row', children: [] } },
  }

  // ── CASE: runtime-kind round-trip through partialize + storage ───────────────
  // Conversation runtime fields survive the registry's persist normalization
  // (normalizeWorkspaceForRegistry) plus a JSON storage
  // round-trip.
  const runtimeBaseWorkspace = useWorkspaceStore.getState().workspaces[0]
  assert.ok(runtimeBaseWorkspace, 'hydrated store exposes a workspace to seed the runtime round-trip')

  // A record that carries its arrangement, as the registry normalizer takes it.
  type LegacyWorkspace = Workspace & {
    layoutModel: IJsonModel
    moduleState?: Record<string, unknown>
  }
  const legacyBase: LegacyWorkspace = {
    ...runtimeBaseWorkspace,
    layoutModel: { global: {}, borders: [], layout: { type: 'row', children: [] } } as IJsonModel,
  }
  const seededRuntimeWorkspace: LegacyWorkspace = {
    ...legacyBase,
    agents: {
      'conv-agent': {
        ...defaultAgent('conv-agent'),
        runtimeKind: 'conversation',
        conversation: { providerId: 'openai-compatible', modelId: 'gpt-4o' },
      },
    },
  }

  const partializedRuntime = JSON.parse(
    JSON.stringify(normalizeWorkspaceForRegistry(seededRuntimeWorkspace)),
  ) as LegacyWorkspace
  assert.equal(
    partializedRuntime.agents['conv-agent']?.runtimeKind,
    'conversation',
    'partialize + storage round-trip preserves the conversation runtime kind',
  )
  assert.deepEqual(
    partializedRuntime.agents['conv-agent']?.conversation,
    { providerId: 'openai-compatible', modelId: 'gpt-4o' },
    'partialize + storage round-trip preserves the provider/model selection',
  )

  // The worktree marker (set when a worktree is opened as a workspace)
  // must survive the full persist normalization + JSON storage round-trip so the
  // Git view + tab glyph still resolve a worktree-backed workspace after a restart.
  const partializedWorktree = JSON.parse(
    JSON.stringify(
      normalizeWorkspaceForRegistry({
        ...legacyBase,
        worktree: { branch: 'spike/parser', baseRef: 'main' },
      }),
    ),
  ) as Workspace
  assert.deepEqual(
    partializedWorktree.worktree,
    { branch: 'spike/parser', baseRef: 'main' },
    'partialize + storage round-trip preserves the worktree marker',
  )
  const partializedNoWorktree = JSON.parse(
    JSON.stringify(normalizeWorkspaceForRegistry({ ...legacyBase, worktree: null })),
  ) as Workspace
  assert.equal(
    partializedNoWorktree.worktree ?? undefined,
    undefined,
    'a workspace without a worktree marker stays without one (no-op for existing workspaces)',
  )

  // The marker's `repoRoot` (the project a worktree was cut from) rides along, and
  // a row written before that field existed still loads with the marker intact —
  // its project is derived from the container path instead.
  const partializedWorktreeRepoRoot = JSON.parse(
    JSON.stringify(
      normalizeWorkspaceForRegistry({
        ...legacyBase,
        worktree: { branch: 'agent/chat-a1b2', baseRef: 'HEAD', repoRoot: '/Users/example/project' },
      }),
    ),
  ) as Workspace
  assert.deepEqual(
    partializedWorktreeRepoRoot.worktree,
    { branch: 'agent/chat-a1b2', baseRef: 'HEAD', repoRoot: '/Users/example/project' },
    'partialize + storage round-trip preserves the worktree marker repoRoot',
  )
  const partializedLegacyWorktree = JSON.parse(
    JSON.stringify(
      normalizeWorkspaceForRegistry({
        ...legacyBase,
        worktree: { branch: 'spike/parser' },
      }),
    ),
  ) as Workspace
  assert.deepEqual(
    partializedLegacyWorktree.worktree,
    { branch: 'spike/parser' },
    'a persisted worktree marker without repoRoot still loads unchanged',
  )
  assert.equal(
    workspaceProjectRoot({
      folderPath: '/Users/example/.builddog-worktrees/project/chat-a1b2',
      worktree: partializedLegacyWorktree.worktree,
    }),
    '/Users/example/project',
    'a legacy marker derives its project from the container path',
  )

  // ── A retired Design Wizard setting in a CURRENT-version envelope ───────────
  // The Design Wizard was deleted 2026-09-08 and its `guidedBriefConversationSessions`
  // opt-in went with it. A profile written by an older build still carries the
  // key, and its envelope is stamped with the CURRENT version, so the migrate
  // ladder never revisits it — merge()'s normalizeAppSettings is what has to drop
  // it, exactly as it does for every other retired key.
  {
    const { WORKSPACE_STORE_VERSION } = await import('./slices/persistenceSlice')
    const settingsEnvelope = JSON.parse(stored['builddog-app-settings']) as {
      state: { appSettings?: Record<string, unknown> }
      version: number
    }
    const persistedAppSettings = (settingsEnvelope.state.appSettings ?? {}) as Record<string, unknown>
    stored['builddog-app-settings'] = JSON.stringify({
      state: {
        ...settingsEnvelope.state,
        appSettings: {
          ...persistedAppSettings,
          guidedBriefConversationSessions: true,
          guidedBriefConversationSessionsOptInReset: true,
        },
      },
      version: WORKSPACE_STORE_VERSION,
    })
    const cliBefore = (useWorkspaceStore.getState().appSettings as Record<string, unknown>).lastSelectedCli
    await useWorkspaceStore.persist.rehydrate()
    const settings = useWorkspaceStore.getState().appSettings as Record<string, unknown>
    assert.equal(
      'guidedBriefConversationSessions' in settings,
      false,
      'merge drops the retired Design Wizard transport opt-in',
    )
    assert.equal(
      'guidedBriefConversationSessionsOptInReset' in settings,
      false,
      'merge drops its one-time reset stamp with it',
    )
    assert.equal(settings.lastSelectedCli, cliBefore, 'no other setting changes as a side effect')
  }

  // ── A stored row layout ─────────────────────────────────────────────────────
  {
    const { WORKSPACE_STORE_VERSION } = await import('./slices/persistenceSlice')
    const settingsEnvelope = JSON.parse(stored['builddog-app-settings']) as {
      state: Record<string, unknown>
      version: number
    }
    const { chatRowLayout: _layout, ...withoutLayout } = settingsEnvelope.state
    const seed = (state: Record<string, unknown>): void => {
      stored['builddog-app-settings'] = JSON.stringify({ state, version: WORKSPACE_STORE_VERSION })
    }
    seed({ ...withoutLayout, chatRowLayout: { lines: [['project', 'agents', 'nonsense']] } })
    await useWorkspaceStore.persist.rehydrate()
    assert.deepEqual(
      useWorkspaceStore.getState().chatRowLayout,
      { lines: [['title', 'project'], ['agents']] },
      'a stored layout is repaired rather than dropped',
    )
    seed(settingsEnvelope.state)
    await useWorkspaceStore.persist.rehydrate()
  }

  // ── A malformed cliModelCatalog in a CURRENT-version envelope ───────────────
  // Store v69 adds `cliModelCatalog`. Its shape rules cannot live only in the
  // migrate ladder: a dev-HMR module swap (or any writer holding un-migrated
  // state) stamps the current version onto a profile the ladder then never looks
  // at again. The envelope below is stamped CURRENT, so the v69 rung never runs
  // and merge() alone has to hold the line: an entry that does not carry the recorded shape is dropped
  // rather than fed to the pickers, and the user's own model ids are untouched
  // either way.
  {
    const { WORKSPACE_STORE_VERSION } = await import('./slices/persistenceSlice')
    const settingsEnvelope = JSON.parse(stored['builddog-app-settings']) as SettingsRecord
    assert.equal(
      settingsEnvelope.version,
      WORKSPACE_STORE_VERSION,
      'the seeded settings envelope is at the current store version, so this exercises merge and not migrate',
    )
    const persistedAppSettings = (settingsEnvelope.state.appSettings ?? {}) as Record<string, unknown>
    const seedCatalog = (cliModelCatalog: unknown): void => {
      stored['builddog-app-settings'] = JSON.stringify({
        state: {
          ...settingsEnvelope.state,
          appSettings: {
            ...persistedAppSettings,
            cliRuntimes: { codex: { command: 'codex', models: ['o4-mini'] } },
            cliModelCatalog,
          },
        },
        version: WORKSPACE_STORE_VERSION,
      })
    }

    seedCatalog({ codex: { models: [{ id: 'gpt-5.6' }], source: 'argv-probe' } })
    // The launch fields are the server's: an envelope's copy of them is never read.
    const runtimesBefore = useWorkspaceStore.getState().appSettings.cliRuntimes
    await useWorkspaceStore.persist.rehydrate()
    const afterMalformed = useWorkspaceStore.getState().appSettings
    assert.equal(
      afterMalformed.cliModelCatalog,
      undefined,
      'merge drops a malformed discovered catalog even at the current store version',
    )
    assert.deepEqual(
      afterMalformed.cliRuntimes,
      runtimesBefore,
      'dropping the discovered catalog never touches the CLI runtimes',
    )

    seedCatalog({
      codex: { models: [{ id: 'gpt-5.6' }, { id: '  ' }], fetchedAt: '2026-07-26T00:00:00Z', source: 'argv-probe' },
    })
    await useWorkspaceStore.persist.rehydrate()
    assert.deepEqual(
      useWorkspaceStore.getState().appSettings.cliModelCatalog,
      { codex: { models: [{ id: 'gpt-5.6' }], fetchedAt: '2026-07-26T00:00:00Z', source: 'argv-probe' } },
      'a well-formed catalog hydrates through merge with its unusable rows removed',
    )
  }

  // Module-contributed workspace types: an explicit non-shell mode survives
  // addWorkspace (it used to be silently dropped to 'standard', stripping every
  // mode-derived surface — panel scopes, run glyphs, the not-installed state).
  {
    const moduleModeId = useWorkspaceStore
      .getState()
      .addWorkspace({ ...raceTemplate, id: 'calendar-mode' }, { name: 'Module Mode Workspace', mode: 'calendar' })
    assert.equal(
      useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === moduleModeId)?.mode,
      'calendar',
      'explicit module mode is persisted, not coerced to standard',
    )
  }

  // ── per-module state bag ─────────────────────────────────────────
  // A module's bag entry rides a created chat's view, as the registry split it
  // off the record, and lands intact.
  {
    const layout = { global: {}, borders: [], layout: { type: 'row', children: [] } } as IJsonModel
    const bagOnly: LegacyWorkspace = {
      ...(persistedWorkspace as Workspace),
      id: 'ws-bag-only',
      layoutModel: layout,
      moduleState: { 'weather-deck': { lastCity: 'Dublin' } },
    }

    // Workspace-sync round-trip: the bag rides the created event's view, as
    // the registry split it off the record, and lands intact.
    const { record: bagRecord } = splitRecordArrangement(bagOnly)
    const syncResult = applyWorkspaceSyncEvent(
      {
        workspaces: [],
        chatViews: [],
        activeChat: null,
        workspaceWindows: [],
        primaryWorkspaceWindowId: 'primary',
        lastAppliedWorkspaceSyncSequence: 0,
      },
      {
        id: 'evt-bag-1',
        type: 'workspace.created',
        sourceWindowId: 'primary',
        sequence: 1,
        createdAt: Date.now(),
        payload: {
          workspace: bagRecord as Workspace,
          view: { ...ownChatView('ws-bag-only'), moduleState: bagOnly.moduleState },
          windowId: 'primary',
          insert: { kind: 'folder_head', folderPath: bagOnly.folderPath },
        },
      },
    )
    assert.equal(syncResult.status, 'applied', 'the created-workspace sync event applies')
    assert.ok(
      syncResult.state.workspaces.some((ws) => ws.id === 'ws-bag-only'),
      'the record lands',
    )
    const syncedView = syncResult.state.chatViews.find((view) => view.chatId === 'ws-bag-only')
    assert.deepEqual(
      syncedView?.moduleState,
      bagOnly.moduleState,
      'workspace-sync round-trips the module-state bag intact',
    )
  }

  // ── the store's generic module-state writer ────────────────────────
  // setWorkspaceModuleState is the SDK setter's backing action: entries write
  // into the bag, null removes, and an unknown workspace reports false.
  {
    const targetId = useWorkspaceStore
      .getState()
      .addWorkspace({ ...raceTemplate, id: 'bag-writer' }, { name: 'Bag Writer Workspace' })
    const store = useWorkspaceStore.getState()
    assert.equal(
      store.setWorkspaceModuleState(targetId, 'weather-deck', { lastCity: 'Cork' }),
      true,
      'a module entry write on a known workspace reports stored',
    )
    assert.deepEqual(
      chatViewOfWorkspace(useWorkspaceStore.getState(), targetId)?.moduleState,
      { 'weather-deck': { lastCity: 'Cork' } },
      'the entry lands in the workspace bag',
    )
    assert.equal(
      store.setWorkspaceModuleState(targetId, 'weather-deck', null),
      true,
      'a null write removes the entry and reports stored',
    )
    assert.equal(
      chatViewOfWorkspace(useWorkspaceStore.getState(), targetId)?.moduleState,
      undefined,
      'removing the last entry drops the bag entirely',
    )
    assert.equal(
      store.setWorkspaceModuleState('ws-does-not-exist', 'weather-deck', {}),
      false,
      'an unknown workspace reports not-stored',
    )
  }

  // Using the switch for CLI version checks is kept as a choice across a restart.
  {
    useWorkspaceStore.getState().setCheckCliVersions(true)
    flushWorkspaceSettingsWrite()
    useWorkspaceStore.setState({ checkCliVersionsChosen: false })
    await useWorkspaceStore.persist.rehydrate()
    assert.equal(useWorkspaceStore.getState().checkCliVersionsChosen, true)
  }

  console.info = originalInfo
  console.log('workspaceStore.persistence.test.ts: ok')
})
