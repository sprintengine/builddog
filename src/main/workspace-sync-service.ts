import {
  agentPatchForWire,
  type WorkspaceFieldsPatch,
  type WorkspaceSyncCommand,
  type WorkspaceSyncCommandResult,
  type WorkspaceSyncEvent,
  type WorkspaceSyncEventType,
  type WorkspaceSyncSnapshot,
  type WorkspaceSyncState,
} from '../shared/workspace-sync'
import {
  chatViewPlacement,
  chatViewsDroppedWith,
  chatViewsOfRecord,
  chatViewToOpen,
  resolveChatViewKey,
  findChatView,
  type WorkspaceCreatedEventPayload,
} from '../shared/workspace-sync'
import { viewIsOfRecord, type ChatView, type ChatViewAddressing, type ChatViewArrangement } from '../shared/chat-views'
import {
  formatEnvironmentRoute,
  isEnvironmentId,
  parseEnvironmentRoute,
} from '../../packages/studio-protocol/src/environment'
import type {
  WorkspaceCreateRequest,
  WorkspaceCreateResult,
  WorkspaceRegistryService,
} from './workspace-registry-service'
import { isRemovalRecorded, type WorkspaceRegistryActor } from '../shared/workspace-registry'
import type { AgentState, Workspace, WorkspaceId } from '../shared/workspace'
import { isRecord } from '../shared/records'
import { isConversationHighlightColor } from '../../packages/conversation-protocol/src/public'
import { copy } from '../shared/copy'

const MAX_REPLAY_EVENTS = 500

// The sequenced broadcast bus over the main-owned workspace registry.
//
// This service used to be a state machine with its own snapshot, explicitly NOT
// authoritative: restart survivors were rebuilt as routing placeholders whose
// mode, agents, and layout were unknown until a renderer re-offered them. The
// registry (`workspace-registry-service.ts`) is authoritative now, so the
// placeholder model, its `workspaceNames`/`workspaceFolderPaths`/
// `workspaceModes` side-maps, and the routing snapshot they patched are gone.
//
// What is left here is the wire: monotonic sequences, duplicate/stale
// rejection, a bounded replay log, command validation, and event minting. The
// direction of authority is what changed — a renderer used to apply locally and
// then tell main; now a renderer ASKS and main DECIDES, and the accepted event
// is the authoritative record of what happened.

type DispatchInput = {
  command: unknown
  sourceWindowId: string
}

type WorkspaceSyncServiceOptions = {
  registry: WorkspaceRegistryService
  maxReplayEvents?: number
  now?: () => number
  // Resolves a CLI's conversation-resume capabilities from the plugin registry.
  // Injected (app-services wires it to the registry) so this service stays a
  // pure state machine; the resolved caps are stamped onto assign_session so
  // stores never re-derive resume from a cli-id allowlist. Default: both false.
  resolveResumeCapabilities?: (cli: string) => { resumeSession: boolean; sessionIdFromCaller: boolean }
}

export type WorkspaceSyncService = ReturnType<typeof createWorkspaceSyncService>

/** Actor names the process boundary a main-originated mutation came through. */
export type WorkspaceMutationActor = WorkspaceRegistryActor

export function createWorkspaceSyncService(options: WorkspaceSyncServiceOptions) {
  const registry = options.registry
  const maxReplayEvents = Math.max(1, Math.floor(options.maxReplayEvents ?? MAX_REPLAY_EVENTS))
  const now = options.now ?? Date.now
  const resolveResumeCapabilities =
    options.resolveResumeCapabilities ?? (() => ({ resumeSession: false, sessionIdFromCaller: false }))
  let nextSequence = registry.getState().lastAppliedWorkspaceSyncSequence + 1
  const events: WorkspaceSyncEvent[] = []
  const eventListeners = new Set<(event: WorkspaceSyncEvent) => void>()

  function state(): WorkspaceSyncState {
    return registry.getState()
  }

  // One clone per registry mutation, not one per read. `getSnapshot` is read
  // from fifteen places in main — a remote session list once took it once PER
  // SESSION for a workspace-name lookup — and each read deep-cloned
  // the whole state (462 workspaces on the owner's machine: ~9 ms a clone, and
  // the 30-second beachball of 2026-09-05 was seconds of them back to back).
  // The registry replaces its state object and bumps its revision on every
  // accepted mutation, so those two together are the cache key; an unchanged
  // registry hands back the same snapshot object. Readers treat it as
  // read-only — the clone still protects the registry, just once.
  let cachedSnapshot: { state: WorkspaceSyncState; revision: number; snapshot: WorkspaceSyncSnapshot } | null = null

  function getSnapshot(): WorkspaceSyncSnapshot {
    const current = state()
    const revision = registry.getRevision()
    if (cachedSnapshot && cachedSnapshot.state === current && cachedSnapshot.revision === revision) {
      return cachedSnapshot.snapshot
    }
    const snapshot = stateToSnapshot(current)
    // What machines' removals took, for a window that was not open to hear them.
    snapshot.state.removedEnvironments = registry
      .getRemovedEnvironments()
      .map(({ environmentId, removedAt }) => ({ environmentId, removedAt }))
    cachedSnapshot = { state: current, revision, snapshot }
    return snapshot
  }

  function getEventsAfter(sequence: unknown): WorkspaceSyncEvent[] {
    if (!Number.isInteger(sequence) || typeof sequence !== 'number' || sequence < 0) return []
    return events
      .filter((event) => event.sequence > sequence)
      .slice(-maxReplayEvents)
      .map(clone)
  }

  function dispatch(input: DispatchInput): WorkspaceSyncCommandResult {
    const sourceWindowId = normalizeId(input.sourceWindowId)
    if (!sourceWindowId) {
      return failure('invalid_source_window', copy.main.workspaceSyncService.workspaceSyncDispatchRequiresA)
    }

    const validation = validateCommand(input.command, state(), sourceWindowId, registry.addressing)
    if (!validation.ok) {
      return failure(validation.reason, validation.message)
    }

    // An agent a window adds (a tab strip's new terminal or chat) is the
    // person's: its record says so, so its hooks run as them.
    validation.command = personStartsWindowAgents(validation.command, state())

    // Tombstones and per-field last-write-wins are the registry's call, not the
    // bus's: a rejection here means the window is behind, and it reverts its
    // optimistic apply to main's value rather than keeping one main refused.
    const precheck = registry.precheckCommand(validation.command)
    if (!precheck.ok) {
      return { ok: false, reason: precheck.reason, message: precheck.message, snapshot: getSnapshot() }
    }

    // A window-composed create is a PROPOSAL, not a write: the record is
    // normalized to what the registry owns and stamped here before it is
    // committed. This is how a record composed in a window — the one shape whose
    // creation logic still lives in the renderer — stays compatible with
    // single-writer authority: the window proposed the payload, main wrote it.
    // Its arrangement goes to the chat's view, which joins the window.
    const command = validation.command
    const created =
      command.type === 'workspace.created'
        ? { ...command.payload, ...registry.adoptRecord(command.payload.workspace) }
        : undefined

    // `announce: false` — the IPC handler broadcasts this one itself so it can
    // skip the window that sent it. That window learns the authoritative
    // outcome from the invoke result, which carries the accepted event
    // (including any value main normalized) or the rejection, so a broadcast
    // back to it would only be a redundant round-trip.
    return emit(command, sourceWindowId, 'ui', false, created)
  }

  /**
   * Create a workspace and return the authoritative record in the SAME call.
   *
   * This is what retires `createWorkspaceConfirmed`'s renderer round-trip and
   * its 7s bus-confirmation poll: the caller never gets back an id it cannot
   * observe, because the id it gets is the one main just committed. With zero
   * windows open it still succeeds — creation is no longer a renderer errand.
   */
  function createWorkspace(
    input: WorkspaceCreateRequest,
    actor: WorkspaceMutationActor,
  ): { ok: true; result: WorkspaceCreateResult } | { ok: false; reason: string; message: string } {
    const modeCheck = registry.precheckWorkspaceMode(input.mode)
    if (!modeCheck.ok) return modeCheck
    const prepared = registry.prepareCreate(input)
    const payload = {
      workspace: prepared.workspace,
      windowId: prepared.windowId,
      insert: { kind: 'folder_head' as const, folderPath: prepared.folderPath },
      ...(input.background ? { activate: false as const } : {}),
    }
    const emitted = emit({ type: 'workspace.created', payload }, prepared.windowId, actor, true, {
      ...payload,
      view: prepared.view,
    })
    if (!emitted.ok) return { ok: false, reason: emitted.reason, message: emitted.message }
    const committed = registry.getRecord(prepared.workspace.id)
    if (!committed) {
      return {
        ok: false,
        reason: 'registry_commit_failed',
        message: copy.main.workspaceSyncService.workspaceWasAcceptedButIs(prepared.workspace.id),
      }
    }
    return { ok: true, result: { ...prepared, workspace: committed } }
  }

  /**
   * Adopt a record a window composed itself — the one
   * mode whose creation logic still lives in the renderer.
   * The record is normalized and committed here, so main remains the only
   * writer and the only persister; the window proposed the payload, it did not
   * write it.
   */
  function adoptWorkspace(
    workspace: Workspace & Partial<ChatViewArrangement>,
    windowId: string,
    folderPath: string | null,
    actor: WorkspaceMutationActor,
    /** `held: false`: kept as a record only, in no window (a copy nobody here asked for). */
    options: { activate?: false; held?: false } = {},
  ): WorkspaceSyncCommandResult {
    const modeCheck = registry.precheckWorkspaceMode(workspace.mode)
    if (!modeCheck.ok) return failure(modeCheck.reason, modeCheck.message)
    const payload = {
      workspace,
      windowId,
      insert: { kind: 'folder_head' as const, folderPath },
      ...(options.activate === false ? { activate: false as const } : {}),
    }
    const adopted = registry.adoptRecord(workspace)
    return emit({ type: 'workspace.created', payload }, windowId, actor, true, {
      ...payload,
      workspace: adopted.workspace,
      view: options.held === false ? null : adopted.view,
    })
  }

  /** Remove a workspace and tombstone its id so a lagging edit cannot resurrect it. */
  function removeWorkspace(workspaceId: WorkspaceId, actor: WorkspaceMutationActor): WorkspaceSyncCommandResult {
    if (!registry.getRecord(workspaceId)) {
      return failure('unknown_workspace', copy.main.workspaceSyncService.workspaceIsNotInThe(workspaceId))
    }
    return emit(
      { type: 'workspace.remove', payload: { workspaceId } },
      registry.getState().primaryWorkspaceWindowId,
      actor,
    )
  }

  /**
   * A machine removed by its route's owner (an SSH machine forgotten, a
   * container deleted, a pairing undone), whoever asked for it: its views go,
   * and every window lets go of what it keeps of the chats of
   * `environmentIds`, named by the shell. Always recorded, with no view of it
   * and nothing named too: a removal is never lost to "nothing to forget".
   */
  function forgetChatViews(
    route: string,
    environmentIds: readonly string[],
    actor: WorkspaceMutationActor,
    /** Names the removal: one delivered again is recorded once. */
    removalId?: string,
  ): WorkspaceSyncCommandResult {
    if (removalId && isRemovalRecorded(registry.getRemovedEnvironments(), removalId))
      return failure('already_recorded', copy.main.workspaceSyncService.theRemovalIsRecordedAlready(removalId))
    const validation = validateForget({ route, environmentIds: [...environmentIds], removalId })
    if (!validation.ok) return failure(validation.reason, validation.message)
    return emit(validation.command, registry.getState().primaryWorkspaceWindowId, actor)
  }

  /**
   * Record a main-originated field change (folder resolution, archive, the
   * scheduler's own bookkeeping). Not last-write-wins: main's subsystems write
   * through the service and carry no user gesture to stamp.
   */
  function updateWorkspaceFields(
    workspaceId: WorkspaceId,
    patch: WorkspaceFieldsPatch,
    actor: WorkspaceMutationActor,
  ): WorkspaceSyncCommandResult {
    if (patch.visitRewoundAt !== undefined) {
      return failure('field_not_editable', copy.main.workspaceSyncService.theVisitClockGoesBack)
    }
    return emit(
      { type: 'workspace.update_fields', payload: { workspaceId, patch, editedAt: now() } },
      registry.getState().primaryWorkspaceWindowId,
      actor,
    )
  }

  /**
   * Mark unread's write, and the only one that may move a chat's visit clock
   * back: `lastVisitedAt` goes to `lastVisitedAt`, stamped with a
   * `visitRewoundAt` of now, which is what lets every reducer take the
   * earlier time (`visitRewindApplies`). It travels as an ordinary
   * `workspace.fields_updated`, so a window applies it as it applies any.
   */
  function rewindVisit(
    workspaceId: WorkspaceId,
    lastVisitedAt: number,
    actor: WorkspaceMutationActor,
  ): WorkspaceSyncCommandResult {
    if (!Number.isFinite(lastVisitedAt)) {
      return failure('invalid_field_value', copy.main.workspaceSyncService.aVisitClockGoesBack)
    }
    if (!registry.getRecord(workspaceId)) {
      return failure('unknown_workspace', copy.main.workspaceSyncService.workspaceIsNotInThe(workspaceId))
    }
    const patch: WorkspaceFieldsPatch = { lastVisitedAt, visitRewoundAt: now() }
    return emit(
      { type: 'workspace.update_fields', payload: { workspaceId, patch, editedAt: now() } },
      registry.getState().primaryWorkspaceWindowId,
      actor,
    )
  }

  /**
   * Record a name main chose itself: a chat's title, taken from its first
   * message (`chat-titler.ts`). It carries the lock as a window's title does,
   * so the name stops moving once it lands.
   *
   * Stamped with the name's current stamp rather than now, as an agent main
   * registers is stamped 0: nobody decided this name, so a person's rename in
   * any window wins over it, even one typed a moment before this write and
   * still on its way to main. A name a person did decide, on a paired device
   * (`conversation.rename`), passes `editedAt` as a window's rename stamps it.
   */
  function renameWorkspace(
    workspaceId: WorkspaceId,
    name: string,
    titleLocked: boolean,
    actor: WorkspaceMutationActor,
    editedAt?: number,
  ): WorkspaceSyncCommandResult {
    const record = registry.getRecord(workspaceId)
    if (!record) return failure('unknown_workspace', copy.main.workspaceSyncService.workspaceIsNotInThe(workspaceId))
    if (!name.trim()) return failure('invalid_workspace_name', copy.main.workspaceSyncService.aWorkspaceNameCannotBe)
    return emit(
      {
        type: 'workspace.rename',
        payload: { workspaceId, name, titleLocked, editedAt: editedAt ?? record.fieldEditedAt?.name ?? 0 },
      },
      registry.getState().primaryWorkspaceWindowId,
      actor,
    )
  }

  /**
   * Record a main-originated agent change. `configEditedAt` defaults to now;
   * a caller writing something no person decided (main registering an agent it
   * launched) passes 0, so any window's edit to that agent — even one stamped
   * before this write arrived — still wins over it.
   */
  function updateWorkspaceAgent(
    workspaceId: WorkspaceId,
    agentId: string,
    patch: Partial<AgentState> | null,
    actor: WorkspaceMutationActor,
    configEditedAt: number = now(),
  ): WorkspaceSyncCommandResult {
    // A field main clears with `undefined` goes as null: the event reaches
    // windows as JSON, which would drop it, and leave their copy stale.
    const wire = patch === null ? null : agentPatchForWire(patch)
    return emit(
      { type: 'workspace.update_agent', payload: { workspaceId, agentId, patch: wire, configEditedAt } },
      registry.getState().primaryWorkspaceWindowId,
      actor,
    )
  }

  /**
   * Subscribe to accepted events. The IPC layer attaches here so an event minted
   * with no source window — a gateway create, an automation, the scheduler —
   * still reaches every window; `dispatch` results are broadcast by the IPC
   * handler itself so it can skip the window that sent the command.
   */
  function subscribeEvents(listener: (event: WorkspaceSyncEvent) => void): () => void {
    eventListeners.add(listener)
    return () => eventListeners.delete(listener)
  }

  return {
    adoptWorkspace,
    createWorkspace,
    dispatch,
    forgetChatViews,
    flush: () => registry.flush(),
    whenWritten: () => registry.whenWritten(),
    getEventsAfter,
    getSnapshot,
    removeWorkspace,
    renameWorkspace,
    rewindVisit,
    subscribeEvents,
    updateWorkspaceAgent,
    updateWorkspaceFields,
  }

  /** Mint, apply, log, and announce one accepted command. */
  function emit(
    command: WorkspaceSyncCommand,
    sourceWindowId: string,
    actor: WorkspaceMutationActor,
    announce = true,
    /** A create's event: the record without its arrangement, and its chat's view. */
    created?: WorkspaceCreatedEventPayload,
  ): WorkspaceSyncCommandResult {
    if (command.type === 'workspace.created' && !created)
      return failure('invalid_workspace', copy.main.workspaceSyncService.aWorkspaceCreationNeedsIts)
    const event: WorkspaceSyncEvent = {
      id: `workspace-sync-${nextSequence}`,
      type: eventTypeForCommand(command),
      sourceWindowId,
      sequence: nextSequence,
      createdAt: now(),
      payload: created
        ? clone(created)
        : eventPayloadForCommand(command, state(), resolveResumeCapabilities, now, registry.addressing),
    } as WorkspaceSyncEvent

    if (!registry.applyEvent(event, actor)) {
      return failure('event_apply_failed', copy.main.workspaceSyncService.workspaceSyncCommandCouldNot)
    }

    nextSequence += 1
    events.push(event)
    if (events.length > maxReplayEvents) events.splice(0, events.length - maxReplayEvents)
    if (announce) {
      for (const listener of eventListeners) listener(clone(event))
    }
    return { ok: true, event: clone(event) }
  }
}

function failure(reason: string, message: string): WorkspaceSyncCommandResult {
  return { ok: false, reason, message }
}

function stateToSnapshot(state: WorkspaceSyncState): WorkspaceSyncSnapshot {
  const { lastAppliedWorkspaceSyncSequence: sequence, ...snapshotState } = state
  return {
    sequence,
    state: clone(snapshotState),
  }
}

type ValidationResult = { ok: true; command: WorkspaceSyncCommand } | { ok: false; reason: string; message: string }

function validateCommand(
  input: unknown,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  if (!isRecord(input) || typeof input.type !== 'string' || !isRecord(input.payload)) {
    return reject('invalid_command', copy.main.workspaceSyncService.workspaceSyncCommandMustInclude)
  }

  switch (input.type) {
    case 'workspace_window.set_active':
      return validateSetActive(input.payload, state, sourceWindowId, addressing)
    case 'workspace.move_to_window':
      return validateMoveToWindow(input.payload, state, sourceWindowId, addressing)
    case 'workspace_window.update_placement':
      return validatePlacement(input.payload, state, sourceWindowId)
    case 'workspace_window.close':
      return validateWindowClose(input.payload, state, sourceWindowId)
    case 'workspace.created':
      return validateWorkspaceCreated(input.payload, state, sourceWindowId)
    case 'agent_terminal.assign_session':
      return validateAssignSession(input.payload, state, sourceWindowId, addressing)
    case 'agent_terminal.update_launch_state':
      return validateLaunchState(input.payload, state, sourceWindowId, addressing)
    case 'workspace.rename':
      return validateRename(input.payload)
    case 'workspace.update_layout':
      return validateUpdateLayout(input.payload, state, sourceWindowId, addressing)
    case 'workspace.update_fields':
      return validateUpdateFields(input.payload)
    case 'workspace.update_agent':
      return validateUpdateAgent(input.payload)
    case 'workspace.remove':
      return validateRemove(input.payload)
    case 'chat_view.place':
      return validatePlace(input.payload)
    case 'chat_view.forget':
      // A window forgets views; which Studios' data goes is the shell's to say.
      return validateForget({ route: input.payload.route })
    case 'chat_view.open':
      return validateOpen(input.payload, state, addressing)
    case 'chat_view.close':
      return validateClose(input.payload, state, sourceWindowId, addressing)
    default:
      return reject('unknown_command_type', copy.main.workspaceSyncService.workspaceSyncCommandTypeIs(input.type))
  }
}

function validateSetActive(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const windowId = normalizeId(payload.windowId)
  if (!windowId) return reject('invalid_window_id', copy.main.workspaceSyncService.activeWorkspaceCommandsRequireA)
  if (windowId !== sourceWindowId) {
    return reject(
      'window_authority_mismatch',
      copy.main.workspaceSyncService.windowCannotChangeActiveWorkspace(sourceWindowId, windowId),
    )
  }
  const windowState = state.workspaceWindows.find((candidate) => candidate.id === windowId)
  if (!windowState) return reject('unknown_window', copy.main.workspaceSyncService.windowIsNotKnownTo(windowId))
  const named = payload.chat === null ? null : normalizeId(payload.chat)
  if (payload.chat !== null && !named) {
    return reject('invalid_chat', copy.main.workspaceSyncService.activeChatCommandsRequireA)
  }
  // A key this window had before the registry re-keyed the view reaches it, never another window's view.
  const resolved = named === null ? null : resolveChatViewKey(state, named, addressing, sourceWindowId)
  if (resolved && !resolved.ok) return reject(resolved.reason, copy.main.workspaceSyncService.chatIsNotOneView(named))
  const chat = resolved ? resolved.key : null
  if (chat && !windowState.chats.includes(chat)) {
    return reject('chat_not_in_window', copy.main.workspaceSyncService.chatIsNotHeldBy(chat, windowId))
  }
  return { ok: true, command: { type: 'workspace_window.set_active', payload: { windowId, chat } } }
}

function validateMoveToWindow(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const named = normalizeId(payload.chat)
  const resolved = named ? resolveChatViewKey(state, named, addressing, sourceWindowId) : null
  const chat = resolved?.ok ? resolved.key : named
  const toWindowId = normalizeId(payload.toWindowId)
  const fromWindowId = payload.fromWindowId === null ? null : normalizeId(payload.fromWindowId)
  if (!chat || !toWindowId || (payload.fromWindowId !== null && !fromWindowId)) {
    return reject('invalid_move_payload', copy.main.workspaceSyncService.moveCommandsRequireAChat)
  }
  if (!findChatView(state, chat)) {
    return reject('unknown_chat_view', copy.main.workspaceSyncService.chatIsNotHeldBy2(chat))
  }
  if (fromWindowId && fromWindowId !== sourceWindowId) {
    return reject(
      'window_authority_mismatch',
      copy.main.workspaceSyncService.windowCannotMoveAChat(sourceWindowId, fromWindowId),
    )
  }
  const sourceWindow = state.workspaceWindows.find((windowState) => windowState.id === sourceWindowId)
  if (!sourceWindow)
    return reject('unknown_source_window', copy.main.workspaceSyncService.sourceWindowIsNotKnown(sourceWindowId))
  if (!sourceWindow.chats.includes(chat)) {
    return reject('chat_not_in_source_window', copy.main.workspaceSyncService.chatIsNotHeldBy3(chat, sourceWindowId))
  }
  return {
    ok: true,
    command: {
      type: 'workspace.move_to_window',
      payload: { chat, fromWindowId, toWindowId, makeActive: payload.makeActive === true },
    },
  }
}

function validatePlacement(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
): ValidationResult {
  const windowId = normalizeId(payload.windowId)
  if (!windowId) return reject('invalid_window_id', copy.main.workspaceSyncService.placementCommandsRequireAWindow)
  if (windowId !== sourceWindowId) {
    return reject(
      'window_authority_mismatch',
      copy.main.workspaceSyncService.windowCannotUpdatePlacementFor(sourceWindowId, windowId),
    )
  }
  if (!state.workspaceWindows.some((candidate) => candidate.id === windowId)) {
    return reject('unknown_window', copy.main.workspaceSyncService.windowIsNotKnownTo(windowId))
  }
  const bounds = payload.bounds
  if (bounds !== null && !isBounds(bounds)) {
    return reject('invalid_bounds', copy.main.workspaceSyncService.placementCommandsRequireFiniteBounds)
  }
  if (payload.displayId !== null && payload.displayId !== undefined && !isFiniteNumber(payload.displayId)) {
    return reject('invalid_display_id', copy.main.workspaceSyncService.placementDisplayIdMustBe)
  }
  return {
    ok: true,
    command: {
      type: 'workspace_window.update_placement',
      payload: {
        windowId,
        bounds: bounds ? { ...bounds } : null,
        isMaximized: payload.isMaximized === true,
        displayId: isFiniteNumber(payload.displayId) ? payload.displayId : null,
      },
    },
  }
}

function validateWindowClose(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
): ValidationResult {
  const windowId = normalizeId(payload.windowId)
  const fallbackWindowId = normalizeId(payload.fallbackWindowId)
  if (!windowId || !fallbackWindowId) {
    return reject('invalid_close_payload', copy.main.workspaceSyncService.closeCommandsRequireAWindow)
  }
  if (windowId !== sourceWindowId) {
    return reject(
      'window_authority_mismatch',
      copy.main.workspaceSyncService.windowCannotCloseWindow(sourceWindowId, windowId),
    )
  }
  if (windowId === state.primaryWorkspaceWindowId) {
    return reject('cannot_close_primary_window', copy.main.workspaceSyncService.workspaceSyncCannotCloseThe)
  }
  if (!state.workspaceWindows.some((candidate) => candidate.id === windowId)) {
    return reject('unknown_window', copy.main.workspaceSyncService.windowIsNotKnownTo(windowId))
  }
  if (!state.workspaceWindows.some((candidate) => candidate.id === fallbackWindowId)) {
    return reject('unknown_fallback_window', copy.main.workspaceSyncService.fallbackWindowIsNotKnown(fallbackWindowId))
  }
  return { ok: true, command: { type: 'workspace_window.close', payload: { windowId, fallbackWindowId } } }
}

function validateWorkspaceCreated(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
): ValidationResult {
  if (!isRecord(payload.workspace)) {
    return reject('invalid_workspace', copy.main.workspaceSyncService.workspaceCreationCommandsRequireA)
  }
  const workspaceId = normalizeId(payload.workspace.id)
  const windowId = normalizeId(payload.windowId)
  if (!workspaceId || !windowId) {
    return reject('invalid_workspace_created_payload', copy.main.workspaceSyncService.workspaceCreationCommandsRequire)
  }
  if (windowId !== sourceWindowId) {
    return reject(
      'window_authority_mismatch',
      copy.main.workspaceSyncService.windowCannotCreateAWorkspace(sourceWindowId, windowId),
    )
  }
  if (!state.workspaceWindows.some((candidate) => candidate.id === windowId)) {
    return reject('unknown_window', copy.main.workspaceSyncService.windowIsNotKnownTo(windowId))
  }
  // A same-id create is a duplicate, full stop. The placeholder exception this
  // check used to carry ("accept a re-offer over a restart placeholder to heal
  // the mode main lost") is gone with the placeholder: main never loses the
  // mode now, so there is nothing to heal and a duplicate is only ever a bug.
  if (state.workspaces.some((workspace) => workspace.id === workspaceId)) {
    return reject('workspace_already_exists', copy.main.workspaceSyncService.workspaceAlreadyExists(workspaceId))
  }
  if (!isRecord(payload.workspace.agents)) {
    return reject('invalid_workspace', copy.main.workspaceSyncService.workspaceCreationCommandsRequireA2)
  }
  // Another machine's chat is opened by its address (`chat_view.open`), never
  // made here as a record standing for it. A create an older window queued
  // before that (a paired chat's attached record) is refused, not given a view.
  if (payload.workspace.remoteOrigin !== undefined && payload.workspace.remoteOrigin !== null) {
    return reject('remote_origin_retired', copy.main.workspaceSyncService.aChatOnAnotherMachine)
  }
  if (!isRecord(payload.insert) || payload.insert.kind !== 'folder_head') {
    return reject('invalid_insert', copy.main.workspaceSyncService.workspaceCreationCommandsRequireA3)
  }
  if (
    payload.insert.folderPath !== null &&
    payload.insert.folderPath !== undefined &&
    typeof payload.insert.folderPath !== 'string'
  ) {
    return reject('invalid_insert', copy.main.workspaceSyncService.workspaceCreationFolderPathMust)
  }
  const folderPath = payload.insert.folderPath === null ? null : normalizeOptionalString(payload.insert.folderPath)
  return {
    ok: true,
    command: {
      type: 'workspace.created',
      payload: {
        // A create an older window queued may still name the machine an SSH
        // or WSL chat was a copy of (`environment`): no record does since
        // format 10, so the record is this computer's chat without it.
        workspace: withoutRetiredFields(clone(payload.workspace)) as Workspace,
        windowId,
        insert: { kind: 'folder_head', folderPath },
        // A chat started from this window without being brought to the
        // front (⌘⏎ from New chat): the echo must leave the window as it is.
        ...(payload.activate === false ? { activate: false as const } : {}),
      },
    },
  }
}

/** A created record without the fields that once named another machine's chat. */
function withoutRetiredFields(workspace: Record<string, unknown>): Record<string, unknown> {
  const { environment: _environment, remoteOrigin: _remoteOrigin, ...kept } = workspace
  return kept
}

function validateRename(payload: Record<string, unknown>): ValidationResult {
  const workspaceId = normalizeId(payload.workspaceId)
  if (!workspaceId)
    return reject('invalid_workspace_id', copy.main.workspaceSyncService.renameCommandsRequireAWorkspace)
  if (typeof payload.name !== 'string' || !payload.name.trim()) {
    return reject('invalid_workspace_name', copy.main.workspaceSyncService.renameCommandsRequireANon)
  }
  const editedAt = editedAtOf(payload.editedAt)
  if (editedAt === null)
    return reject('invalid_edited_at', copy.main.workspaceSyncService.renameCommandsRequireANumeric)
  if (payload.titleLocked !== undefined && typeof payload.titleLocked !== 'boolean') {
    return reject('invalid_title_locked', copy.main.workspaceSyncService.renameCommandFieldTitleLockedMust)
  }
  return {
    ok: true,
    command: {
      type: 'workspace.rename',
      payload: {
        workspaceId,
        name: payload.name,
        ...(payload.titleLocked !== undefined ? { titleLocked: payload.titleLocked } : {}),
        editedAt,
      },
    },
  }
}

function validateUpdateLayout(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const named = normalizeId(payload.chat)
  if (!named) return reject('invalid_chat', copy.main.workspaceSyncService.layoutCommandsRequireAChat)
  const resolved = resolveChatViewKey(state, named, addressing, sourceWindowId)
  if (!resolved.ok) return reject(resolved.reason, copy.main.workspaceSyncService.chatIsNotOneView(named))
  const chat = resolved.key
  if (!isRecord(payload.layoutModel)) {
    return reject('invalid_layout_model', copy.main.workspaceSyncService.layoutCommandsRequireAFlexLayout)
  }
  const editedAt = editedAtOf(payload.editedAt)
  if (editedAt === null)
    return reject('invalid_edited_at', copy.main.workspaceSyncService.layoutCommandsRequireANumeric)
  return {
    ok: true,
    command: {
      type: 'workspace.update_layout',
      payload: {
        chat,
        layoutModel: clone(payload.layoutModel) as unknown as ChatView['layoutModel'],
        editedAt,
      },
    },
  }
}

// The fields a window may edit. Anything outside this list is main's own
// (session assignment, launch flags) and is
// refused rather than silently dropped, so a caller learns its patch did
// nothing instead of believing it landed.
const EDITABLE_FIELDS = [
  'folderPath',
  'folderMissing',
  'settledAt',
  'settledOverride',
  'autoSettleEnabled',
  'autoCompactEnabled',
  'snoozedUntil',
  'highlight',
  'worktree',
  'lastTerminalActivityAt',
  'lastUserMessageAt',
  'lastTurnEndedAt',
  'lastVisitedAt',
  // Not `visitRewoundAt`: it is the one stamp that lets a patch lower the
  // visit clock, so only Mark unread's own command writes it (`rewindVisit`).
] as const

// The domain of each typed editable field. A wrong-shaped value would persist
// and broadcast to every window, and the readers of these fields are plain
// `typeof` tests — a string clock would make the rest sweep read NaN, an
// unknown override would park a row out of the sweep forever.
const FIELD_VALUE_CHECKS: Partial<Record<(typeof EDITABLE_FIELDS)[number], (value: unknown) => boolean>> = {
  settledAt: (value) => value === null || (typeof value === 'number' && Number.isFinite(value)),
  settledOverride: (value) => value === null || value === 'settled' || value === 'active',
  autoSettleEnabled: (value) => value === null || typeof value === 'boolean',
  autoCompactEnabled: (value) => value === null || typeof value === 'boolean',
  snoozedUntil: (value) => value === null || (typeof value === 'number' && Number.isFinite(value)),
  // A star and one of the row menu's colours: what a paired device reads back
  // off the chat list (`parseConversationWireHighlight`).
  highlight: (value) =>
    value === null ||
    (isRecord(value) &&
      typeof value.starred === 'boolean' &&
      (value.color === null || isConversationHighlightColor(value.color))),
  lastTerminalActivityAt: (value) => value === null || (typeof value === 'number' && Number.isFinite(value)),
  lastUserMessageAt: (value) => value === null || (typeof value === 'number' && Number.isFinite(value)),
  lastTurnEndedAt: (value) => value === null || (typeof value === 'number' && Number.isFinite(value)),
  lastVisitedAt: (value) => value === null || (typeof value === 'number' && Number.isFinite(value)),
}

function fieldValueIsWellFormed(key: string, value: unknown): boolean {
  const check = FIELD_VALUE_CHECKS[key as (typeof EDITABLE_FIELDS)[number]]
  return check ? check(value) : true
}

function validateUpdateFields(payload: Record<string, unknown>): ValidationResult {
  const workspaceId = normalizeId(payload.workspaceId)
  if (!workspaceId) return reject('invalid_workspace_id', copy.main.workspaceSyncService.fieldCommandsRequireAWorkspace)
  if (!isRecord(payload.patch))
    return reject('invalid_patch', copy.main.workspaceSyncService.fieldCommandsRequireAPatch)
  const editedAt = editedAtOf(payload.editedAt)
  if (editedAt === null) return reject('invalid_edited_at', copy.main.workspaceSyncService.fieldCommandsRequireANumeric)
  const patch: WorkspaceFieldsPatch = {}
  for (const [key, value] of Object.entries(payload.patch)) {
    if (value === undefined) continue
    if (!(EDITABLE_FIELDS as readonly string[]).includes(key)) {
      return reject('field_not_editable', copy.main.workspaceSyncService.workspaceFieldIsNotEditable(key))
    }
    if (!fieldValueIsWellFormed(key, value)) {
      return reject('invalid_field_value', copy.main.workspaceSyncService.workspaceFieldWasSentA(key))
    }
    ;(patch as Record<string, unknown>)[key] = clone(value)
  }
  if (Object.keys(patch).length === 0) {
    return reject('empty_patch', copy.main.workspaceSyncService.fieldCommandsRequireAtLeast)
  }
  return { ok: true, command: { type: 'workspace.update_fields', payload: { workspaceId, patch, editedAt } } }
}

function validateUpdateAgent(payload: Record<string, unknown>): ValidationResult {
  const workspaceId = normalizeId(payload.workspaceId)
  const agentId = normalizeId(payload.agentId)
  if (!workspaceId || !agentId) {
    return reject('invalid_agent_payload', copy.main.workspaceSyncService.agentCommandsRequireWorkspaceAnd)
  }
  if (payload.patch !== null && !isRecord(payload.patch)) {
    return reject('invalid_patch', copy.main.workspaceSyncService.agentCommandsRequireAPatch)
  }
  const configEditedAt = editedAtOf(payload.configEditedAt)
  if (configEditedAt === null) {
    return reject('invalid_edited_at', copy.main.workspaceSyncService.agentCommandsRequireANumeric)
  }
  return {
    ok: true,
    command: {
      type: 'workspace.update_agent',
      payload: {
        workspaceId,
        agentId,
        patch: payload.patch === null ? null : (clone(payload.patch) as Partial<AgentState>),
        configEditedAt,
      },
    },
  }
}

function validatePlace(payload: Record<string, unknown>): ValidationResult {
  const route = typeof payload.route === 'string' ? parseEnvironmentRoute(payload.route) : null
  if (!route) return reject('invalid_route', copy.main.workspaceSyncService.placingViewsRequiresTheRoute)
  if (!isEnvironmentId(payload.environmentId))
    return reject('invalid_environment_id', copy.main.workspaceSyncService.placingViewsRequiresTheEnvironment)
  return {
    ok: true,
    command: {
      type: 'chat_view.place',
      payload: { route: formatEnvironmentRoute(route), environmentId: payload.environmentId },
    },
  }
}

function validateForget(payload: Record<string, unknown>): ValidationResult {
  const route = typeof payload.route === 'string' ? parseEnvironmentRoute(payload.route) : null
  if (!route) return reject('invalid_route', copy.main.workspaceSyncService.forgettingViewsRequiresTheRoute)
  // A name that is not an environment id is dropped, never the whole forget:
  // the route still goes, with the Studios that are named properly.
  const named = Array.isArray(payload.environmentIds) ? payload.environmentIds : []
  const environmentIds = [...new Set(named.filter((id): id is string => isEnvironmentId(id)))]
  const removalId = typeof payload.removalId === 'string' && payload.removalId ? payload.removalId : null
  return {
    ok: true,
    command: {
      type: 'chat_view.forget',
      payload: {
        route: formatEnvironmentRoute(route),
        ...(environmentIds.length > 0 ? { environmentIds } : {}),
        ...(removalId ? { removalId } : {}),
      },
    },
  }
}

function validateOpen(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  addressing: ChatViewAddressing,
): ValidationResult {
  const windowId = normalizeId(payload.windowId)
  if (!windowId) return reject('invalid_window_id', copy.main.workspaceSyncService.openingAChatRequiresThe)
  // A window closed before the open arrived is not brought back; only Move to
  // New Window, which says so, has the registry make the window.
  const newWindow = payload.newWindow === true
  if (!newWindow && !state.workspaceWindows.some((windowState) => windowState.id === windowId))
    return reject('unknown_window', copy.main.workspaceSyncService.windowIsNotKnownTo(windowId))
  const chat = isRecord(payload.chat) ? payload.chat : null
  const chatId = chat ? normalizeId(chat.chatId) : ''
  if (!chat || !chatId) return reject('invalid_chat', copy.main.workspaceSyncService.openingAChatRequiresIts)
  const route = chat.route === null ? null : typeof chat.route === 'string' ? parseEnvironmentRoute(chat.route) : null
  if (chat.route !== null && !route)
    return reject('invalid_route', copy.main.workspaceSyncService.openingAChatRequiresThe2)
  if (chat.environmentId !== null && chat.environmentId !== undefined && !isEnvironmentId(chat.environmentId))
    return reject('invalid_environment_id', copy.main.workspaceSyncService.aChatsEnvironmentIdMust)
  const target = {
    chatId,
    route: route ? formatEnvironmentRoute(route) : null,
    environmentId: typeof chat.environmentId === 'string' ? chat.environmentId : null,
  }
  // This Studio's own chat opens only while its record is here: an open sent
  // before the chat was removed would otherwise bring a view of nothing back.
  // Another machine's chat is that machine's, opened by its address whether
  // or not a record here stands for it (a paired desktop's never has one).
  const view = chatViewToOpen(state, target, addressing)
  if (target.route === null && !state.workspaces.some((record) => viewIsOfRecord(view, record, addressing)))
    return reject('no_chat_record', copy.main.workspaceSyncService.noChatHereIsIt(view.key))
  return {
    ok: true,
    command: {
      type: 'chat_view.open',
      payload: {
        chat: target,
        windowId,
        activate: payload.activate !== false,
        ...(revealAgentOf(payload.revealAgent) ? { revealAgent: revealAgentOf(payload.revealAgent)! } : {}),
        ...(newWindow ? { newWindow: true as const } : {}),
      },
    },
  }
}

function revealAgentOf(value: unknown): { agentId: string; name: string } | null {
  if (!isRecord(value)) return null
  const agentId = normalizeId(value.agentId)
  if (!agentId) return null
  return { agentId, name: typeof value.name === 'string' && value.name.trim() ? value.name.trim() : agentId }
}

function validateClose(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const named = normalizeId(payload.chat)
  if (!named) return reject('invalid_chat', copy.main.workspaceSyncService.closingAChatRequiresIts)
  // A chat deleted on its machine closes from any window; a guessed key only reaches this window's view.
  const resolved = resolveChatViewKey(state, named, addressing, sourceWindowId, { anyWindow: true })
  if (!resolved.ok) return reject(resolved.reason, copy.main.workspaceSyncService.chatIsNotOneView(named))
  const chat = resolved.key
  return { ok: true, command: { type: 'chat_view.close', payload: { chat } } }
}

function validateRemove(payload: Record<string, unknown>): ValidationResult {
  const workspaceId = normalizeId(payload.workspaceId)
  if (!workspaceId)
    return reject('invalid_workspace_id', copy.main.workspaceSyncService.removeCommandsRequireAWorkspace)
  return { ok: true, command: { type: 'workspace.remove', payload: { workspaceId } } }
}

function validateAssignSession(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const workspaceId = normalizeId(payload.workspaceId)
  const agentId = normalizeId(payload.agentId)
  const sessionId = normalizeId(payload.sessionId)
  const cli = normalizeId(payload.cli)
  if (!workspaceId || !agentId || !sessionId || !cli) {
    return reject('invalid_terminal_session_payload', copy.main.workspaceSyncService.terminalSessionCommandsRequire)
  }
  const ownership = validateSourceWindowOwnsWorkspace(state, sourceWindowId, workspaceId, addressing)
  if (!ownership.ok) return ownership
  return {
    ok: true,
    command: { type: 'agent_terminal.assign_session', payload: { workspaceId, agentId, sessionId, cli } },
  }
}

function validateLaunchState(
  payload: Record<string, unknown>,
  state: WorkspaceSyncState,
  sourceWindowId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const workspaceId = normalizeId(payload.workspaceId)
  const agentId = normalizeId(payload.agentId)
  if (!workspaceId || !agentId) {
    return reject('invalid_terminal_launch_payload', copy.main.workspaceSyncService.terminalLaunchStateCommandsRequire)
  }
  const ownership = validateSourceWindowOwnsWorkspace(state, sourceWindowId, workspaceId, addressing)
  if (!ownership.ok) return ownership
  const commandPayload: Extract<WorkspaceSyncCommand, { type: 'agent_terminal.update_launch_state' }>['payload'] = {
    workspaceId,
    agentId,
  }
  if (payload.cliSessionId !== undefined) {
    if (payload.cliSessionId !== null && !normalizeId(payload.cliSessionId)) {
      return reject(
        'invalid_terminal_launch_payload',
        copy.main.workspaceSyncService.terminalLaunchStateFieldCliSessionId,
      )
    }
    commandPayload.cliSessionId = payload.cliSessionId === null ? null : normalizeId(payload.cliSessionId)
  }
  for (const key of ['cliStartRequested', 'cliHasLaunched', 'cliOnboardingPromptSent', 'cliResumeAvailable'] as const) {
    if (payload[key] !== undefined) {
      if (typeof payload[key] !== 'boolean') {
        return reject(
          'invalid_terminal_launch_payload',
          copy.main.workspaceSyncService.terminalLaunchStateFieldMust(key),
        )
      }
      commandPayload[key] = payload[key]
    }
  }
  return { ok: true, command: { type: 'agent_terminal.update_launch_state', payload: commandPayload } }
}

function validateSourceWindowOwnsWorkspace(
  state: WorkspaceSyncState,
  sourceWindowId: string,
  workspaceId: string,
  addressing: ChatViewAddressing,
): ValidationResult {
  const record = state.workspaces.find((workspace) => workspace.id === workspaceId)
  if (!record) {
    return reject('unknown_workspace', copy.main.workspaceSyncService.workspaceIsNotKnownTo(workspaceId))
  }
  const sourceWindow = state.workspaceWindows.find((windowState) => windowState.id === sourceWindowId)
  if (!sourceWindow)
    return reject('unknown_source_window', copy.main.workspaceSyncService.sourceWindowIsNotKnown(sourceWindowId))
  // The window holds the chat's view (this Studio's, or a copy's at its machine).
  if (!chatViewsOfRecord(state, record, addressing).some((view) => sourceWindow.chats.includes(view.key))) {
    return reject(
      'workspace_not_in_source_window',
      copy.main.workspaceSyncService.workspaceIsNotAssignedTo(workspaceId, sourceWindowId),
    )
  }
  return {
    ok: true,
    command: { type: 'workspace_window.set_active', payload: { windowId: sourceWindowId, chat: null } },
  }
}

// Most accepted events carry the validated command payload verbatim. The close
// event additionally records the workspace ids the fallback window inherits,
// computed from the closing window's current membership in the service snapshot
// (the same set the reducer routes to the fallback).
function eventPayloadForCommand(
  command: WorkspaceSyncCommand,
  state: WorkspaceSyncState,
  resolveResumeCapabilities: (cli: string) => { resumeSession: boolean; sessionIdFromCaller: boolean },
  now: () => number,
  addressing: ChatViewAddressing,
): unknown {
  if (command.type === 'workspace_window.close') {
    const closing = state.workspaceWindows.find((windowState) => windowState.id === command.payload.windowId)
    return {
      ...clone(command.payload),
      movedChats: closing ? [...closing.chats] : [],
    }
  }
  if (command.type === 'agent_terminal.assign_session') {
    // Resolve resume capabilities authoritatively from the registry and stamp
    // them onto the broadcast event, so every applier stores the value given
    // instead of re-deriving resume behavior from `cli`.
    const caps = resolveResumeCapabilities(command.payload.cli)
    return {
      ...clone(command.payload),
      cliResumeAvailable: caps.resumeSession,
      cliUsesStableSessionId: caps.sessionIdFromCaller,
    }
  }
  if (command.type === 'chat_view.place') {
    // The registry ranks two views of one address; every window applies its outcome.
    return {
      ...clone(command.payload),
      ...clone(chatViewPlacement(state, command.payload.route, command.payload.environmentId)),
    }
  }
  if (command.type === 'chat_view.open') {
    return {
      view: clone(chatViewToOpen(state, command.payload.chat, addressing)),
      windowId: command.payload.windowId,
      activate: command.payload.activate,
      ...(command.payload.revealAgent ? { revealAgent: { ...command.payload.revealAgent } } : {}),
    }
  }
  if (command.type === 'workspace.remove') {
    const removed = state.workspaces.find((record) => record.id === command.payload.workspaceId)
    const remaining = { ...state, workspaces: state.workspaces.filter((record) => record !== removed) }
    return {
      workspaceId: command.payload.workspaceId,
      removedAt: now(),
      droppedChats: removed ? chatViewsDroppedWith(remaining, [removed], addressing) : [],
    }
  }
  return clone(command.payload)
}

function eventTypeForCommand(command: WorkspaceSyncCommand): WorkspaceSyncEventType {
  switch (command.type) {
    case 'workspace_window.set_active':
      return 'workspace_window.active_changed'
    case 'workspace.move_to_window':
      return 'workspace.moved_to_window'
    case 'workspace_window.update_placement':
      return 'workspace_window.placement_updated'
    case 'workspace_window.close':
      return 'workspace_window.closed'
    case 'workspace.created':
      return 'workspace.created'
    case 'agent_terminal.assign_session':
      return 'agent_terminal.session_assigned'
    case 'agent_terminal.update_launch_state':
      return 'agent_terminal.launch_state_updated'
    case 'workspace.rename':
      return 'workspace.renamed'
    case 'workspace.update_layout':
      return 'workspace.layout_updated'
    case 'workspace.update_fields':
      return 'workspace.fields_updated'
    case 'workspace.update_agent':
      return 'workspace.agents_updated'
    case 'workspace.remove':
      return 'workspace.removed'
    case 'chat_view.place':
      return 'chat_view.placed'
    case 'chat_view.forget':
      return 'chat_view.forgotten'
    case 'chat_view.open':
      return 'chat_view.opened'
    case 'chat_view.close':
      return 'chat_view.closed'
  }
}

function reject(reason: string, message: string): ValidationResult {
  return { ok: false, reason, message }
}

function editedAtOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function normalizeId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return typeof value === 'string' ? value : null
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBounds(value: unknown): value is { x: number; y: number; width: number; height: number } {
  if (!isRecord(value)) return false
  return (
    isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.width) && isFiniteNumber(value.height)
  )
}

function clone<T>(value: T): T {
  return globalThis.structuredClone ? globalThis.structuredClone(value) : JSON.parse(JSON.stringify(value))
}

/** A window's command with each agent it adds marked as the person's; anything else as it came. */
export function personStartsWindowAgents(
  command: WorkspaceSyncCommand,
  current: WorkspaceSyncState,
): WorkspaceSyncCommand {
  const person = { kind: 'person' as const }
  if (command.type === 'workspace.update_agent') {
    const { workspaceId, agentId, patch } = command.payload
    const known = current.workspaces.find((workspace) => workspace.id === workspaceId)?.agents[agentId]
    if (!patch || known || patch.startedBy) return command
    return { ...command, payload: { ...command.payload, patch: { ...patch, startedBy: person } } }
  }
  if (command.type === 'workspace.created') {
    const agents = command.payload.workspace.agents ?? {}
    if (Object.values(agents).every((agent) => agent?.startedBy)) return command
    return {
      ...command,
      payload: {
        ...command.payload,
        workspace: {
          ...command.payload.workspace,
          agents: Object.fromEntries(
            Object.entries(agents).map(([id, agent]) => [
              id,
              agent && !agent.startedBy ? { ...agent, startedBy: person } : agent,
            ]),
          ),
        },
      },
    }
  }
  return command
}
