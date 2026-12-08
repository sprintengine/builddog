/**
 * The main-owned workspace registry — the single authoritative store
 * for workspace domain state, and the single writer.
 *
 * Before this, the registry lived in the renderer's zustand store and main held
 * a mirror it declared non-authoritative: restart survivors came back as routing
 * placeholders whose mode/agents/layout were unknown, `workspace.create` had to
 * round-trip through a window and poll the bus for 7s to confirm, and gateway
 * tools refused placeholder workspaces with no live terminal. All three
 * followed from "who is allowed to mint a workspace"; this service is the
 * answer, and every creator — the UI, the gateway, automations, capability
 * modules, the scheduler, the phone — converges on it.
 *
 * Division of labour: pure record math is in `src/shared/workspace-registry.ts`,
 * fs and the write queue in `src/main/workspace-registry-store.ts`, and the
 * sequenced broadcast bus stays in `src/main/workspace-sync-service.ts`, which
 * mints events and calls back into this service to apply them. This service
 * never mutates state behind the bus's back: every accepted mutation is an
 * applied event, so main and every window converge through one code path.
 */
import { randomUUID } from 'crypto'
import {
  addRemovedEnvironments,
  addWorkspaceRegistryTombstone,
  emptyWorkspaceRegistryFieldStamps,
  emptyWorkspaceRegistryFile,
  isWorkspaceTombstoned,
  normalizeWorkspaceForRegistry,
  shouldApplyFieldEdit,
  stampWorkspaceVisitClockAtBirth,
  toWorkspaceRegistryRecord,
  WORKSPACE_REGISTRY_SCHEMA_VERSION,
  type WorkspaceRegistryActor,
  type WorkspaceRegistryFieldStamps,
  type WorkspaceRegistryFile,
  type WorkspaceRegistryRecord,
  type WorkspaceRegistryStampedField,
  type WorkspaceRegistryRemovedEnvironment,
  type WorkspaceRegistryTombstone,
} from '../shared/workspace-registry'
import { instantiateTemplateAgentIds } from '../shared/agent-ids'
import {
  chatViewKeyOf,
  EMPTY_CHAT_VIEW_LAYOUT,
  isWaitingChatViewKey,
  splitRecordArrangement,
  viewOfRecord,
  type ChatView,
  type ChatViewAddressing,
} from '../shared/chat-views'
import { resolveHeadlessLayoutTemplate } from '../shared/layouts/templates'
import { isDefaultWorkspaceName } from '../shared/workspace-title'
import { isRetiredWorkspaceMode } from '../shared/workspace-mode'
import {
  applyWorkspaceSyncEvent,
  type WorkspaceSyncCommand,
  type WorkspaceSyncEvent,
  type WorkspaceSyncState,
} from '../shared/workspace-sync'
import type {
  AgentId,
  AgentState,
  Workspace,
  WorkspaceId,
  WorkspaceMode,
  WorkspaceWindowId,
  WorkspaceWorktree,
} from '../shared/workspace'
import { hostIdToRecord, type ExecutionHostId } from '../shared/execution-host'
import type { WorkspaceRegistryStore } from './workspace-registry-store'
import { copy } from '../shared/copy'

export type WorkspaceRegistryDiagnostic = {
  level: 'warning'
  title: string
  message: string
  details?: string
}

export type WorkspaceRegistryServiceOptions = {
  store: WorkspaceRegistryStore
  /**
   * Where a new chat's view is kept: this Studio's environment id (its own
   * chats), and the id a route last answered as (a paired chat's record,
   * until opening a chat by its address replaces it, PR 3c-4b-2).
   */
  addressing: ChatViewAddressing
  now?: () => number
  newWorkspaceId?: () => string
  logDiagnostic?: (diagnostic: WorkspaceRegistryDiagnostic) => void
}

export type WorkspaceCreateRequest = {
  name?: string
  folderPath?: string | null
  templateId?: string
  mode?: WorkspaceMode
  /** Target window; defaults to the primary window, which always exists. */
  windowId?: WorkspaceWindowId
  /** The machine on this computer it runs on; absent or `local` is this one. */
  hostId?: ExecutionHostId | null
  /** Marks a workspace whose folder is a worktree, filed under the project it was cut from. */
  worktree?: WorkspaceWorktree | null
  /**
   * Agent records it is born with, so a window never sees a tab with no agent
   * behind it. Keyed by the template's id for the agent, a record follows that
   * agent to the fresh id the workspace gives it; keyed by an id named in
   * `templateAgentIds`, it is that agent already.
   */
  agents?: Record<AgentId, AgentState>
  /**
   * The id a template agent takes, keyed by the template's id for it, for a
   * caller that minted its agent before the workspace (main's new chat). Every
   * template agent not named here gets a fresh id.
   */
  templateAgentIds?: Record<AgentId, AgentId>
  /**
   * The name is one the app derived (a chat named after the first message main
   * sent it), so it is not locked: the chat's titler may still replace it with
   * a model-written title (`text-generation/chat-titler.ts`). Absent, a name
   * that is not app-minted locks.
   */
  titleOpen?: boolean
  /** The scheduled agent whose run this chat is; see `Workspace.scheduledAgentId`. */
  scheduledAgentId?: string
  /**
   * Join the window without becoming its active workspace (the
   * `workspace.created` event's `activate: false`), for a chat started on
   * nobody's request at that moment.
   */
  background?: boolean
  /**
   * A chat made from a session a person ran in an agent CLI, born with that
   * session's dates: created when it started, and last messaged and answered
   * when it last moved. The sidebar orders by those, so an import of weeks of
   * history files in beneath the chats of today rather than above them.
   */
  imported?: { startedAt: number; lastActiveAt: number }
}

export type WorkspaceCreateResult = {
  workspace: WorkspaceRegistryRecord
  /** The view of the new chat that joins `windowId`. */
  view: ChatView
  windowId: WorkspaceWindowId
  folderPath: string | null
}

export type WorkspaceRegistryPrecheck = { ok: true } | { ok: false; reason: string; message: string }

export type WorkspaceRegistryService = ReturnType<typeof createWorkspaceRegistryService>

export function createWorkspaceRegistryService(options: WorkspaceRegistryServiceOptions) {
  const now = options.now ?? Date.now
  const newWorkspaceId = options.newWorkspaceId ?? (() => randomUUID().replace(/-/g, '').slice(0, 21))
  const listeners = new Set<(state: WorkspaceSyncState) => void>()

  const loaded = options.store.read()
  let file: WorkspaceRegistryFile = loaded.status === 'loaded' ? loaded.file : emptyWorkspaceRegistryFile(now())
  // Whether the registry is every record there is: not while one that did not
  // read stands in its place, until the next write replaces it whole.
  let recordsKnown = loaded.status !== 'unreadable'
  if (loaded.status === 'unreadable') {
    // not-copy: This entry goes only to the diagnostics log on disk, which no window shows.
    options.logDiagnostic?.({
      level: 'warning',
      title: 'Workspace registry unreadable',
      message:
        'The workspace registry could not be read, so the chat list starts empty. The damaged rows are left ' +
        'as they were until the next change writes the registry again.',
      details: loaded.details,
    })
  }

  let state: WorkspaceSyncState = fileToState(file)

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  function getState(): WorkspaceSyncState {
    return state
  }

  function getRecords(): WorkspaceRegistryRecord[] {
    return state.workspaces as WorkspaceRegistryRecord[]
  }

  function getRecord(workspaceId: WorkspaceId): WorkspaceRegistryRecord | null {
    return getRecords().find((record) => record.id === workspaceId) ?? null
  }

  function getRevision(): number {
    return file.revision
  }

  function getTombstones(): WorkspaceRegistryTombstone[] {
    return file.tombstones
  }

  /** The Studios machines' removals took, kept for windows that were not open to hear them. */
  function getRemovedEnvironments(): WorkspaceRegistryRemovedEnvironment[] {
    return file.removedEnvironments.map((entry) => ({ ...entry }))
  }

  // -------------------------------------------------------------------------
  // Mutation — every accepted change arrives as an applied bus event
  // -------------------------------------------------------------------------

  /**
   * Apply a sequenced event minted by the bus. Returns false when the pure
   * reducer refuses it (a sequence gap or an unapplicable payload), which the
   * bus reports as a rejection rather than persisting a state main did not
   * actually reach.
   */
  function applyEvent(event: WorkspaceSyncEvent, actor: WorkspaceRegistryActor): boolean {
    const applied = applyWorkspaceSyncEvent(state, event)
    if (applied.status !== 'applied') return false
    state = applied.state
    commit(event, actor)
    return true
  }

  /**
   * Bump the store revision once per accepted mutation, stamp the records the
   * event touched, record a tombstone for a removal, then persist and wake
   * subscribers. One counter orders broadcasts; the per-record copy answers "is
   * this record newer than mine" after a partial apply.
   */
  function commit(event: WorkspaceSyncEvent, actor: WorkspaceRegistryActor): void {
    const at = now()
    const revision = file.revision + 1
    for (const workspaceId of touchedWorkspaceIds(event)) {
      const record = getRecord(workspaceId)
      if (record) record.revision = revision
    }
    stampEditedFields(event)
    if (event.type === 'workspace.created') {
      const created = getRecord(event.payload.workspace.id)
      if (created) stampWorkspaceVisitClockAtBirth(created, at)
    }

    let tombstones = file.tombstones
    if (event.type === 'workspace.removed') {
      tombstones = addWorkspaceRegistryTombstone(
        tombstones,
        { id: event.payload.workspaceId, removedAt: at, revision },
        at,
      )
    }

    // What a removal took is kept for windows that were not open to hear it;
    // every change lets go of what is past the bound.
    const removedEnvironments = addRemovedEnvironments(
      file.removedEnvironments,
      event.type === 'chat_view.forgotten'
        ? {
            environmentIds: event.payload.environmentIds ?? [],
            removedAt: event.createdAt,
            removalId: event.payload.removalId ?? null,
          }
        : { environmentIds: [], removedAt: at, removalId: null },
      at,
    )

    file = {
      schemaVersion: WORKSPACE_REGISTRY_SCHEMA_VERSION,
      revision,
      changedAt: at,
      lastWrite: { actor, at: new Date(at).toISOString() },
      workspaces: getRecords(),
      chatViews: state.chatViews,
      workspaceWindows: state.workspaceWindows,
      primaryWorkspaceWindowId: state.primaryWorkspaceWindowId,
      activeChat: state.activeChat,
      // An empty registry says so: the last removal emptied it.
      registryEmptyState:
        state.workspaces.length === 0
          ? (file.registryEmptyState ?? { reason: 'user_removed_all', updatedAt: new Date(at).toISOString() })
          : null,
      tombstones,
      removedEnvironments,
    }
    recordsKnown = true
    options.store.write(persistableFile(file))
    for (const listener of listeners) listener(state)
  }

  function stampEditedFields(event: WorkspaceSyncEvent): void {
    const stamp = (workspaceId: WorkspaceId, field: WorkspaceRegistryStampedField, editedAt: number): void => {
      const record = getRecord(workspaceId)
      if (record) {
        record.fieldEditedAt = { ...emptyWorkspaceRegistryFieldStamps(), ...record.fieldEditedAt, [field]: editedAt }
      }
    }
    switch (event.type) {
      case 'workspace.renamed':
        stamp(event.payload.workspaceId, 'name', event.payload.editedAt)
        break
      case 'workspace.fields_updated':
        if (event.payload.patch.folderPath !== undefined) {
          stamp(event.payload.workspaceId, 'folderPath', event.payload.editedAt)
        }
        if (event.payload.patch.settledAt !== undefined) {
          stamp(event.payload.workspaceId, 'settledAt', event.payload.editedAt)
        }
        if (event.payload.patch.settledOverride !== undefined) {
          stamp(event.payload.workspaceId, 'settledOverride', event.payload.editedAt)
        }
        if (event.payload.patch.autoSettleEnabled !== undefined) {
          stamp(event.payload.workspaceId, 'autoSettleEnabled', event.payload.editedAt)
        }
        if (event.payload.patch.autoCompactEnabled !== undefined) {
          stamp(event.payload.workspaceId, 'autoCompactEnabled', event.payload.editedAt)
        }
        break
      default:
        break
    }
  }

  /**
   * Reject a command before the bus mints an event for it.
   *
   * Two rules live here, and only here:
   * - **Tombstones.** A command naming a recently removed workspace is refused
   *   rather than silently resurrecting the record — without this, a lagging
   *   window's optimistic edit against a workspace another window deleted would
   *   re-create it.
   * - **Per-field last-write-wins.** A command older than the field's stamp is
   *   dropped; the caller learns the rejection and reverts its optimistic apply
   *   to main's value, and the current value is still on the bus for every
   *   other window.
   *
   * A third, for creation: a record whose mode is retired is refused, so a
   * window still holding a row main dropped on load cannot propose it back.
   */
  function precheckCommand(command: WorkspaceSyncCommand): WorkspaceRegistryPrecheck {
    if (command.type === 'workspace.created') return precheckWorkspaceMode(command.payload.workspace.mode)
    // A place or a forget that would change nothing is not an event: every
    // window would apply it and the sequence would move for no change.
    if (command.type === 'chat_view.place') {
      const { route, environmentId } = command.payload
      const waits = state.chatViews.some(
        (view) =>
          view.environmentId === null &&
          view.route === route &&
          !isWaitingChatViewKey(chatViewKeyOf({ ...view, environmentId })),
      )
      return waits
        ? { ok: true }
        : { ok: false, reason: 'nothing_to_place', message: copy.main.workspaceRegistryService.noViewWaitsOn(route) }
    }
    // A forget that names the environments the machine took is an event with
    // no view of it too: every window lets go of what it keeps of their chats.
    if (command.type === 'chat_view.forget') {
      const { route, environmentIds } = command.payload
      return state.chatViews.some((view) => view.route === route) || (environmentIds?.length ?? 0) > 0
        ? { ok: true }
        : { ok: false, reason: 'nothing_to_forget', message: copy.main.workspaceRegistryService.noViewIsOfA(route) }
    }
    if (command.type === 'workspace.update_layout') {
      const view = state.chatViews.find((candidate) => candidate.key === command.payload.chat)
      if (!view)
        return {
          ok: false,
          reason: 'unknown_chat_view',
          message: copy.main.workspaceRegistryService.noWindowHolds(command.payload.chat),
        }
      if (!shouldApplyFieldEdit(view.layoutEditedAt, command.payload.editedAt))
        return {
          ok: false,
          reason: 'stale_edit',
          message: copy.main.workspaceRegistryService.aNewerLayoutOfIs(command.payload.chat),
        }
      return { ok: true }
    }
    const workspaceId = registryCommandWorkspaceId(command)
    if (!workspaceId) return { ok: true }
    if (isWorkspaceTombstoned(file.tombstones, workspaceId)) {
      return {
        ok: false,
        reason: 'unknown_workspace',
        message: copy.main.workspaceRegistryService.workspaceWasRemovedTheEdit(workspaceId),
      }
    }
    const record = getRecord(workspaceId)
    if (!record) {
      return {
        ok: false,
        reason: 'unknown_workspace',
        message: copy.main.workspaceRegistryService.workspaceIsNotInThe(workspaceId),
      }
    }
    // A record that entered through an older path may carry no stamp map; an
    // unstamped field reads as never-edited, so the first write wins rather
    // than the read throwing inside main's command path.
    const stamps = record.fieldEditedAt ?? emptyWorkspaceRegistryFieldStamps()
    for (const [field, editedAt] of stampedFieldsForCommand(command)) {
      if (!shouldApplyFieldEdit(stamps[field] ?? 0, editedAt)) {
        return {
          ok: false,
          reason: 'stale_edit',
          message:
            `A newer edit to "${field}" on workspace "${workspaceId}" is already applied; ` +
            'this window is behind and converges on the current value.',
        }
      }
    }
    if (command.type === 'workspace.update_agent') {
      const agent = record.agents[command.payload.agentId]
      const currentStamp = typeof agent?.configEditedAt === 'number' ? agent.configEditedAt : 0
      if (!shouldApplyFieldEdit(currentStamp, command.payload.configEditedAt)) {
        return {
          ok: false,
          reason: 'stale_edit',
          message:
            `A newer edit to agent "${command.payload.agentId}" in workspace "${workspaceId}" is already ` +
            'applied; this window is behind and converges on the current value.',
        }
      }
    }
    return { ok: true }
  }

  // -------------------------------------------------------------------------
  // Creation
  // -------------------------------------------------------------------------

  /** Refuse a mode no build can render any more (`RETIRED_WORKSPACE_MODES`). */
  function precheckWorkspaceMode(mode: unknown): WorkspaceRegistryPrecheck {
    if (!isRetiredWorkspaceMode(mode)) return { ok: true }
    return {
      ok: false,
      reason: 'retired_workspace_mode',
      message: copy.main.workspaceRegistryService.workspaceModeWasRetiredThe(String(mode)),
    }
  }

  /**
   * Mint the record a `workspace.created` event will carry.
   *
   * The caller applies the returned record through the bus, which is what makes
   * the new id observable in the same tick and retires the 7s confirmation poll.
   */
  function prepareCreate(input: WorkspaceCreateRequest): WorkspaceCreateResult {
    const folderPath = normalizeOptionalString(input.folderPath)
    const windowId = resolveTargetWindowId(input.windowId)
    const hostId = hostIdToRecord(input.hostId, folderPath)
    const template = resolveHeadlessLayoutTemplate({ templateId: input.templateId })
    const createdAt = now()
    const name = normalizeOptionalString(input.name) ?? defaultWorkspaceName(template.name, getRecords().length + 1)
    // The template's agent ids are placeholders every workspace made from it
    // would share; this workspace's agents take ids of their own.
    const instantiated = instantiateTemplateAgentIds(template.layout, { assign: input.templateAgentIds })
    const workspace: Workspace = {
      id: newWorkspaceId(),
      name,
      // A workspace given a meaningful name locks its title at creation so the
      // first prompt never auto-titles over it — the same rule the renderer's
      // creation path applies. An app-minted name ("Chat 63" from the New chat
      // button, "Solo 4" from a headless create) is NOT meaningful and stays
      // open for the first prompt to name.
      ...(isDefaultWorkspaceName(name, template.name) || input.titleOpen ? {} : { titleLocked: true }),
      mode: input.mode ?? 'standard',
      folderPath,
      folderMissing: false,
      // This machine is written only for a folder inside a distribution, which
      // would otherwise read back as that distribution (owner ruling 2026-10-03).
      ...(hostId ? { hostId } : {}),
      ...(input.worktree ? { worktree: input.worktree } : {}),
      ...(input.scheduledAgentId?.trim() ? { scheduledAgentId: input.scheduledAgentId.trim() } : {}),
      templateId: template.id,
      agents: rekeyTemplateAgents(input.agents, instantiated.agentIds),
      worktreeState: { containerPath: null, entries: {}, updatedAt: null },
      createdAt,
      ...(input.imported
        ? {
            createdAt: input.imported.startedAt,
            lastUserMessageAt: input.imported.lastActiveAt,
            lastTurnEndedAt: input.imported.lastActiveAt,
            // Seen as of its last move: the person ran that session, and an
            // import of weeks of history is not weeks of unread finishes.
            lastVisitedAt: input.imported.lastActiveAt,
          }
        : {}),
    }
    return {
      workspace: toWorkspaceRegistryRecord(workspace, file.revision + 1, stampsForCreate(createdAt)),
      view: viewOfRecord(workspace, { layoutModel: instantiated.layout }, createdAt, options.addressing),
      windowId,
      folderPath,
    }
  }

  /**
   * Adopt a full record composed elsewhere — a creation path that carries
   * layout logic living in the window. Main stays the only WRITER: the record
   * is normalized to what the registry owns, stamped, and persisted here. The
   * renderer proposes; main decides and persists.
   */
  function adoptRecord(body: Workspace): { workspace: WorkspaceRegistryRecord; view: ChatView } {
    // The arrangement a body was made with goes to its chat's view; a body
    // with none (a copy) gets an empty layout, which the window fills.
    const { record, arrangement } = splitRecordArrangement(body)
    const existing = getRecord(record.id)
    const createdAt = record.createdAt || now()
    const workspace = toWorkspaceRegistryRecord(
      normalizeWorkspaceForRegistry(record as Workspace),
      file.revision + 1,
      existing?.fieldEditedAt ?? stampsForCreate(createdAt),
    )
    const layoutModel = arrangement.layoutModel ?? EMPTY_CHAT_VIEW_LAYOUT
    return { workspace, view: viewOfRecord(workspace, { ...arrangement, layoutModel }, createdAt, options.addressing) }
  }

  function resolveTargetWindowId(requested?: WorkspaceWindowId): WorkspaceWindowId {
    const trimmed = requested?.trim()
    if (trimmed && state.workspaceWindows.some((windowState) => windowState.id === trimmed)) return trimmed
    return state.primaryWorkspaceWindowId
  }

  /** Whether the registry is every record there is: false while one that did not read stands in its place. */
  function knowsEveryRecord(): boolean {
    return recordsKnown
  }

  function subscribe(listener: (state: WorkspaceSyncState) => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return {
    /** Where views are kept: this Studio's id, and the id each route answered as. */
    addressing: options.addressing,
    getState,
    getRecords,
    getRecord,
    getRevision,
    /**
     * Mint an id for a record a caller composes itself and then hands to
     * `adoptRecord` (a record composed in a window). One generator
     * for both creation shapes, so a composed record's id is indistinguishable
     * from a `prepareCreate` one.
     */
    newWorkspaceId,
    getTombstones,
    getRemovedEnvironments,
    applyEvent,
    precheckCommand,
    precheckWorkspaceMode,
    prepareCreate,
    adoptRecord,
    knowsEveryRecord,
    subscribe,
    flush: () => options.store.flush(),
    /** Settles once every change accepted so far is on disk (`WorkspaceRegistryStore.whenWritten`). */
    whenWritten: () => options.store.whenWritten(),
  }

  function fileToState(source: WorkspaceRegistryFile): WorkspaceSyncState {
    const next: WorkspaceSyncState = {
      workspaces: source.workspaces.map((record) => ({ ...record })),
      chatViews: source.chatViews.map((view) => ({ ...view })),
      activeChat: source.activeChat,
      workspaceWindows: source.workspaceWindows.map((windowState) => ({
        ...windowState,
        chats: [...windowState.chats],
        bounds: windowState.bounds ? { ...windowState.bounds } : null,
      })),
      primaryWorkspaceWindowId: source.primaryWorkspaceWindowId,
      // The bus owns the sequence; a restart restarts it, and windows resync
      // from the snapshot rather than replaying across the restart boundary.
      lastAppliedWorkspaceSyncSequence: 0,
    }
    ensurePrimaryWindow(next)
    return next
  }

  /**
   * Detach the snapshot handed to the store from live state. The write is
   * debounced by 250 ms and serializes at flush time, so anything still
   * aliasing the live arrays could be mutated between the queue and the write
   * — the file would then carry a state main never committed at that revision.
   */
  function persistableFile(source: WorkspaceRegistryFile): WorkspaceRegistryFile {
    return {
      ...source,
      workspaces: source.workspaces.map((record) =>
        toWorkspaceRegistryRecord(record, record.revision, record.fieldEditedAt),
      ),
      chatViews: source.chatViews.map((view) => ({ ...view })),
      workspaceWindows: source.workspaceWindows.map((windowState) => ({
        ...windowState,
        chats: [...windowState.chats],
        bounds: windowState.bounds ? { ...windowState.bounds } : null,
      })),
      tombstones: source.tombstones.map((entry) => ({ ...entry })),
      removedEnvironments: source.removedEnvironments.map((entry) => ({ ...entry })),
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ensurePrimaryWindow(state: WorkspaceSyncState): void {
  if (state.workspaceWindows.some((windowState) => windowState.id === state.primaryWorkspaceWindowId)) return
  state.workspaceWindows.unshift({
    id: state.primaryWorkspaceWindowId,
    kind: 'primary',
    chats: [],
    activeChat: null,
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: 0,
    lastFocusedAt: 0,
  })
}

/** Records a bump applies to, so an unrelated workspace's revision stays put. */
function touchedWorkspaceIds(event: WorkspaceSyncEvent): WorkspaceId[] {
  switch (event.type) {
    case 'workspace.created':
      return [event.payload.workspace.id]
    case 'workspace.renamed':
    case 'workspace.fields_updated':
    case 'workspace.agents_updated':
    case 'agent_terminal.session_assigned':
    case 'agent_terminal.launch_state_updated':
      return [event.payload.workspaceId]
    default:
      return []
  }
}

function registryCommandWorkspaceId(command: WorkspaceSyncCommand): WorkspaceId | null {
  switch (command.type) {
    case 'workspace.rename':
    case 'workspace.update_fields':
    case 'workspace.update_agent':
    case 'workspace.remove':
      return command.payload.workspaceId
    default:
      return null
  }
}

function stampedFieldsForCommand(command: WorkspaceSyncCommand): [WorkspaceRegistryStampedField, number][] {
  switch (command.type) {
    case 'workspace.rename':
      return [['name', command.payload.editedAt]]
    case 'workspace.update_fields': {
      const fields: [WorkspaceRegistryStampedField, number][] = []
      if (command.payload.patch.folderPath !== undefined) fields.push(['folderPath', command.payload.editedAt])
      if (command.payload.patch.settledAt !== undefined) fields.push(['settledAt', command.payload.editedAt])
      if (command.payload.patch.settledOverride !== undefined) {
        fields.push(['settledOverride', command.payload.editedAt])
      }
      if (command.payload.patch.autoSettleEnabled !== undefined) {
        fields.push(['autoSettleEnabled', command.payload.editedAt])
      }
      if (command.payload.patch.autoCompactEnabled !== undefined) {
        fields.push(['autoCompactEnabled', command.payload.editedAt])
      }
      if (command.payload.patch.snoozedUntil !== undefined) fields.push(['snoozedUntil', command.payload.editedAt])
      return fields
    }
    default:
      return []
  }
}

function stampsForCreate(createdAt: number): WorkspaceRegistryFieldStamps {
  // A freshly minted record's fields were "edited" at creation, so the first
  // real user edit (which is necessarily later) always wins over the seed.
  return { ...emptyWorkspaceRegistryFieldStamps(), name: createdAt, folderPath: createdAt }
}

// A record handed in under the template's id for an agent moves to the id that
// agent took in this workspace, so it stays the agent behind that tab. A record
// under any other key is kept as it came.
function rekeyTemplateAgents(
  agents: Record<AgentId, AgentState> | undefined,
  templateAgentIds: Record<AgentId, AgentId>,
): Record<AgentId, AgentState> {
  const rekeyed: Record<AgentId, AgentState> = {}
  for (const [key, agent] of Object.entries(agents ?? {})) {
    const id = Object.hasOwn(templateAgentIds, key) ? templateAgentIds[key] : key
    rekeyed[id] = id === key ? agent : { ...agent, id }
  }
  return rekeyed
}

function defaultWorkspaceName(templateName: string, ordinal: number): string {
  return `${templateName} ${ordinal}`
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed.length > 0 ? trimmed : null
}
