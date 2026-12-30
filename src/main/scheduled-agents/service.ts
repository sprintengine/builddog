// The one door onto scheduled agents that every caller goes through — the New
// chat panel over IPC, an extension through the SDK, an agent through the MCP
// tools — so each write is validated the same way and the scheduler hears of it.

import { randomUUID } from 'node:crypto'

import type { CliPermissionPreset } from '../../shared/cli-permission-preset'
import { isLooserCliPermissionPreset } from '../../shared/cli-permission-preset'
import {
  scheduledAgentsPauseHolds,
  validateScheduledAgentDraft,
  type ScheduledAgent,
  type ScheduledAgentDraft,
  type ScheduledAgentFile,
  type ScheduledAgentLastRun,
  type ScheduledAgentRun,
  type ScheduledAgentView,
  type ScheduledAgentWriteResult,
  type ScheduledAgentsPause,
} from '../../shared/scheduled-agents'
import { refuseScheduledAgentRun } from '../automation/launch-permission-cap'
import { moduleConversationCeiling } from '../module-host/module-conversation-service'
import { clampToInvoker, invokerCeiling } from '../module-host/extension-invocation'
import type { ScheduledAgentsScheduler } from './scheduler'
import type { ScheduledPromptImages } from './prompt-images'
import type { ScheduledAttachmentBytes, ScheduledAttachments } from './attachments'
import type { ScheduledAgentStoreDraft, ScheduledAgentsStore } from './store'
import { parseMachinePath } from '../../shared/machine-paths'
import { wslRouteOfMachine } from '../../shared/environment-clients'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

/** Lowers a validated draft's preset before it is stored; the identity when absent. */
type CapPreset = (preset: CliPermissionPreset | null) => CliPermissionPreset | null

/** What an edit does with the pictures and files that a schedule keeps. */
export type ScheduledAgentFilesChange = {
  /** The ones it still keeps, by id; the rest are deleted. */
  keep: readonly string[]
  /** New ones, with their bytes. */
  add: readonly ScheduledAttachmentBytes[]
}

export type ScheduledAgentsService = {
  /** Settles once the schedule file has been read: a list asked before then would be empty. */
  loaded(): Promise<void>
  list(options?: { ownerModuleId?: string }): ScheduledAgentView[]
  get(id: string): ScheduledAgentView | null
  /** With `files`, the pictures and files it keeps, written to its folder before the write answers. */
  create(
    input: unknown,
    options?: { ownerModuleId?: string; capPreset?: CapPreset; files?: readonly ScheduledAttachmentBytes[] },
  ): Promise<ScheduledAgentWriteResult>
  /** Without `files`, the pictures and files it keeps stay as they are. */
  update(
    id: string,
    input: unknown,
    options?: { ownerModuleId?: string; capPreset?: CapPreset; files?: ScheduledAgentFilesChange },
  ): Promise<ScheduledAgentWriteResult>
  remove(id: string, options?: { ownerModuleId?: string }): Promise<{ ok: true } | { ok: false; message: string }>
  runNow(
    id: string,
    options?: { ownerModuleId?: string },
  ): Promise<{ ok: true; run: ScheduledAgentLastRun } | { ok: false; message: string }>
  markFailureSeen(id: string): Promise<void>
  /**
   * Stop its runs at their times until it is resumed. A run already going is
   * left alone, and Run now still runs it. Pausing a paused one keeps the time
   * it was first paused at.
   */
  pause(id: string, options?: { ownerModuleId?: string }): Promise<ScheduledAgentWriteResult>
  /** Run on its schedule again, from its first time after now: no time missed while paused is made up. */
  resume(id: string, options?: { ownerModuleId?: string }): Promise<ScheduledAgentWriteResult>
  /** Every scheduled agent paused at once, while that holds; null when it does not. */
  pausedAll(): ScheduledAgentsPause | null
  /**
   * Pause every scheduled agent until `until` (null: until `resumeAll`). Each
   * one's own pause is kept apart from this, so resuming them all leaves a
   * schedule paused on its own paused. Pausing them all again moves the until
   * and keeps when it began.
   */
  pauseAll(until: number | null): Promise<{ ok: true; pause: ScheduledAgentsPause } | { ok: false; message: string }>
  /**
   * End the pause of every scheduled agent. `ended`: only that pause, which
   * came to its until — not one the person has set since.
   */
  resumeAll(ended?: ScheduledAgentsPause): Promise<{ ok: true } | { ok: false; message: string }>
  /** Called with the whole list after every change, including a run's outcome. */
  onChanged(listener: (agents: ScheduledAgentView[]) => void): () => void
  /** Something outside a write changed what the list says: a run finished, the computer woke. */
  notifyChanged(): void
  /**
   * Called when a run has started its chat, with the scheduled agent as it
   * ran (its `lastRun` that run) and the chat. A one-time schedule is told
   * before it closes itself, so its run is heard even though the list never
   * shows it again.
   */
  onRun(listener: (agent: ScheduledAgentView, run: ScheduledAgentRun) => void): () => void
  /** A run finished starting, however it went: the scheduler's report. */
  notifyRan(agent: ScheduledAgent, run: ScheduledAgentLastRun): void
}

export type ScheduledAgentsServiceDeps = {
  store: ScheduledAgentsStore
  scheduler: ScheduledAgentsScheduler
  now?: () => number
  /** Keeps the images a prompt names past the temp folder's clearing (`prompt-images.ts`). Absent, prompts are stored as written. */
  promptImages?: ScheduledPromptImages
  /** Where the pictures and files a schedule keeps are written (`attachments.ts`). Absent, a schedule keeps none. */
  attachments?: ScheduledAttachments
  /** Why this machine cannot run a schedule now (the scheduler's `waitingFor`); absent, every one can. */
  waitingFor?: (agent: ScheduledAgent) => string | null
  /**
   * Why no schedule may run on this machine at all, in a sentence for the
   * person (its managed policy); null when they may. While it says so, nothing
   * is made, changed, resumed or run, and each schedule says why it waits.
   */
  refusal?: () => string | null
  /** The platform a `wsl:` machine is read on; this process's own unless a test says. */
  platform?: string
}

/**
 * Why a schedule saved here would never run here: its folder is an SSH
 * machine's, or it is set to run in a WSL distribution, whose chat agents are
 * that distribution's own. It is made on that machine's own BuildDog instead;
 * null for one this computer runs.
 */
export function scheduleOfAnotherMachine(
  draft: { folderPath: string; hostId?: string | null },
  platform: string = process.platform,
): string | null {
  const machine = parseMachinePath(draft.folderPath)
  if (machine) return copy.main.scheduledAgents.service.itsFolderIsOnMake(machine.id)
  const wsl = wslRouteOfMachine(draft, platform)
  if (wsl) return copy.main.scheduledAgents.service.itRunsInMakeThe(wsl.slice('wsl:'.length))
  return null
}

export function createScheduledAgentsService(deps: ScheduledAgentsServiceDeps): ScheduledAgentsService {
  const now = deps.now ?? Date.now
  const listeners = new Set<(agents: ScheduledAgentView[]) => void>()
  const runListeners = new Set<(agent: ScheduledAgentView, run: ScheduledAgentRun) => void>()

  const refusal = (): { ok: false; message: string } | null => {
    const message = deps.refusal?.() ?? null
    return message === null ? null : { ok: false, message }
  }
  const view = (agent: ScheduledAgent): ScheduledAgentView => {
    // Shown inside a line of its own, so without the sentence's full stop.
    const off = refusal()?.message.replace(/\.$/u, '')
    if (off) return { ...agent, nextRunAt: null, waiting: off }
    const waiting = deps.waitingFor?.(agent) ?? null
    return { ...agent, nextRunAt: deps.scheduler.nextRunAt(agent.id), ...(waiting ? { waiting } : {}) }
  }
  const listViews = (): ScheduledAgentView[] => deps.store.list().map(view)
  // A prompt's temp images, copied where a later run can still read them.
  const withKeptImages = async (draft: ScheduledAgentDraft): Promise<ScheduledAgentDraft> =>
    deps.promptImages ? { ...draft, prompt: await deps.promptImages.keep(draft.prompt) } : draft
  const runningIds = () => new Set(Object.values(deps.store.runs()).map((run) => run.scheduledAgentId))
  const pruneImages = (): void => {
    // A run on its way still sends its prompt and its attachments (after a
    // restart, too), even once its schedule has closed or gone.
    const keep = new Set([...deps.store.list().map((agent) => agent.id), ...runningIds()])
    void deps.attachments?.prune(keep).catch(() => undefined)
    if (!deps.promptImages) return
    const prompts = [
      ...deps.store.list().map((agent) => agent.prompt),
      ...Object.values(deps.store.runs()).map((run) => run.prompt),
    ]
    void deps.promptImages.prune(prompts).catch(() => undefined)
  }
  // Each new picture or file as the record names it, under an id of its own.
  const filesOf = (entries: readonly ScheduledAttachmentBytes[]) =>
    entries.map((entry) => ({
      record: {
        id: `f-${randomUUID().replace(/-/g, '').slice(0, 16)}`,
        name: entry.name,
        kind: entry.kind,
        mediaType: entry.mediaType,
        byteLength: entry.bytes.length,
      } satisfies ScheduledAgentFile,
      bytes: entry.bytes,
    }))
  const notKept = (error: unknown) => ({
    ok: false as const,
    message: copy.main.scheduledAgents.service.thePicturesAndFilesCould(errorMessage(error)),
  })
  const changed = (): void => {
    deps.scheduler.refresh()
    const views = listViews()
    for (const listener of listeners) listener(views)
  }

  // An extension reaches only the scheduled agents it made; the app reaches all.
  const reachable = (id: string, ownerModuleId: string | undefined): ScheduledAgent | null => {
    const agent = deps.store.get(id)
    if (!agent) return null
    if (ownerModuleId !== undefined && agent.ownerModuleId !== ownerModuleId) return null
    return agent
  }
  const notFound = (id: string) => ({
    ok: false as const,
    message: copy.main.scheduledAgents.service.noScheduledAgent(id),
  })
  const capped = (draft: ScheduledAgentDraft, capPreset: CapPreset | undefined): ScheduledAgentDraft =>
    capPreset ? { ...draft, permissionPreset: capPreset(draft.permissionPreset) } : draft
  /** A write the store refused (its file could not be read), as the caller's answer rather than a throw. */
  const refused = (error: unknown) => ({
    ok: false as const,
    message: errorMessage(error),
  })

  return {
    loaded: () => deps.store.load(),
    list(options) {
      const owner = options?.ownerModuleId
      return listViews().filter((agent) => owner === undefined || agent.ownerModuleId === owner)
    },
    get(id) {
      const agent = deps.store.get(id)
      return agent ? view(agent) : null
    },
    async create(input, options) {
      const off = refusal()
      if (off) return off
      const validated = validateScheduledAgentDraft(input, now())
      if (!validated.ok) return validated
      const elsewhere = scheduleOfAnotherMachine(validated.draft, deps.platform)
      if (elsewhere) return { ok: false, message: elsewhere }
      const adding = filesOf(options?.files ?? [])
      if (adding.length > 0 && !deps.attachments)
        return { ok: false, message: copy.main.scheduledAgents.service.thisMachineCannotKeepPictures }
      const draft = await withKeptImages(capped(validated.draft, options?.capPreset))
      let created: ScheduledAgent
      try {
        created = await deps.store.create(
          adding.length > 0 ? { ...draft, attachments: adding.map((entry) => entry.record) } : draft,
          options?.ownerModuleId ?? null,
        )
      } catch (error) {
        return refused(error)
      }
      // Written under the schedule's id once it has one. The scheduler hears
      // of it only after, so no run starts without them; one that cannot be
      // written takes the schedule back with it.
      if (adding.length > 0 && deps.attachments) {
        try {
          await deps.attachments.write(
            created.id,
            adding.map((entry) => ({ ...entry.record, bytes: entry.bytes })),
          )
        } catch (error) {
          await deps.store.remove(created.id).catch(() => false)
          await deps.attachments.removeSchedule(created.id)
          return notKept(error)
        }
      }
      changed()
      pruneImages()
      return { ok: true, agent: view(created) }
    },
    async update(id, input, options) {
      await deps.store.load()
      if (!reachable(id, options?.ownerModuleId)) return notFound(id)
      const off = refusal()
      if (off) return off
      const validated = validateScheduledAgentDraft(input, now())
      if (!validated.ok) return validated
      const elsewhere = scheduleOfAnotherMachine(validated.draft, deps.platform)
      if (elsewhere) return { ok: false, message: elsewhere }
      let draft: ScheduledAgentStoreDraft = await withKeptImages(capped(validated.draft, options?.capPreset))
      // The edit's pictures and files: those it keeps, then the new ones,
      // written before the record names them. Those it dropped go once it is saved.
      const before = deps.store.get(id)?.attachments ?? []
      const adding = filesOf(options?.files?.add ?? [])
      let dropped: string[] = []
      if (options?.files) {
        if (adding.length > 0 && !deps.attachments)
          return { ok: false, message: copy.main.scheduledAgents.service.thisMachineCannotKeepPictures }
        const keep = new Set(options.files.keep)
        const kept = before.filter((file) => keep.has(file.id))
        dropped = before.filter((file) => !keep.has(file.id)).map((file) => file.id)
        if (adding.length > 0) {
          try {
            await deps.attachments!.write(
              id,
              adding.map((entry) => ({ ...entry.record, bytes: entry.bytes })),
            )
          } catch (error) {
            return notKept(error)
          }
        }
        draft = { ...draft, attachments: [...kept, ...adding.map((entry) => entry.record)] }
      }
      const unwrite = () =>
        deps.attachments?.remove(
          id,
          adding.map((entry) => entry.record.id),
        )
      let updated: ScheduledAgent | null
      try {
        updated = await deps.store.update(id, draft)
      } catch (error) {
        await unwrite()
        return refused(error)
      }
      if (!updated) {
        await unwrite()
        return notFound(id)
      }
      if (dropped.length > 0) await deps.attachments?.remove(id, dropped)
      changed()
      pruneImages()
      return { ok: true, agent: view(updated) }
    },
    async remove(id, options) {
      await deps.store.load()
      if (!reachable(id, options?.ownerModuleId)) return notFound(id)
      try {
        await deps.store.remove(id)
      } catch (error) {
        return refused(error)
      }
      // Its pictures and files go with it, unless a run on its way still sends them.
      if (!runningIds().has(id)) await deps.attachments?.removeSchedule(id)
      changed()
      pruneImages()
      return { ok: true }
    },
    async runNow(id, options) {
      await deps.store.load()
      if (!reachable(id, options?.ownerModuleId)) return notFound(id)
      const off = refusal()
      if (off) return off
      const fired = await deps.scheduler.runNow(id)
      if (fired.ok) return { ok: true, run: fired.run }
      if (fired.refused === 'unknown') return notFound(id)
      if (fired.refused === 'waiting')
        return { ok: false, message: copy.main.scheduledAgents.service.itIsWaiting(fired.waiting) }
      return {
        ok: false,
        message:
          fired.refused === 'still_working'
            ? copy.main.scheduledAgents.service.itsLastRunIsStill
            : fired.refused === 'stopped'
              ? copy.main.scheduledAgents.service.buildDogIsQuittingSoThe
              : copy.main.scheduledAgents.service.thatScheduledAgentIsAlready,
      }
    },
    async markFailureSeen(id) {
      // Unsaved when the file could not be read; the failure is still shown.
      await deps.store.markFailureSeen(id).catch(() => undefined)
      changed()
    },
    async pause(id, options) {
      await deps.store.load()
      const agent = reachable(id, options?.ownerModuleId)
      if (!agent) return notFound(id)
      if (agent.pausedAt !== undefined) return { ok: true, agent: view(agent) }
      let paused: ScheduledAgent | null
      try {
        paused = await deps.store.setPaused(id, now())
      } catch (error) {
        return refused(error)
      }
      if (!paused) return notFound(id)
      changed()
      return { ok: true, agent: view(paused) }
    },
    async resume(id, options) {
      await deps.store.load()
      const agent = reachable(id, options?.ownerModuleId)
      if (!agent) return notFound(id)
      const off = refusal()
      if (off) return off
      if (agent.pausedAt === undefined) return { ok: true, agent: view(agent) }
      let resumed: ScheduledAgent | null
      try {
        resumed = await deps.store.setPaused(id, null)
      } catch (error) {
        return refused(error)
      }
      if (!resumed) return notFound(id)
      // Heard before it is viewed, so its next run is the one it now has.
      changed()
      return { ok: true, agent: view(resumed) }
    },
    pausedAll() {
      const pause = deps.store.pausedAll()
      return scheduledAgentsPauseHolds(pause, now()) ? pause : null
    },
    async pauseAll(until) {
      const at = now()
      if (until !== null && (typeof until !== 'number' || !Number.isFinite(until))) {
        return { ok: false, message: copy.main.scheduledAgents.service.pauseThemUntilATime }
      }
      if (until !== null && until <= at)
        return { ok: false, message: copy.main.scheduledAgents.service.thatTimeHasAlreadyPassed }
      await deps.store.load()
      const current = deps.store.pausedAll()
      const pause: ScheduledAgentsPause = {
        since: current && scheduledAgentsPauseHolds(current, at) ? current.since : at,
        until,
      }
      try {
        await deps.store.setPausedAll(pause)
      } catch (error) {
        return refused(error)
      }
      changed()
      return { ok: true, pause }
    },
    async resumeAll(ended) {
      await deps.store.load()
      const off = refusal()
      if (off) return off
      const current = deps.store.pausedAll()
      if (!current) return { ok: true }
      if (ended && (current.since !== ended.since || current.until !== ended.until)) return { ok: true }
      try {
        await deps.store.setPausedAll(null)
      } catch (error) {
        return refused(error)
      }
      changed()
      return { ok: true }
    },
    onChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    notifyChanged: changed,
    onRun(listener) {
      runListeners.add(listener)
      return () => runListeners.delete(listener)
    },
    notifyRan(agent, run) {
      // Only a run that started a chat has one to tell of; one recorded
      // before the chat's agent was kept has no agent to name.
      if (!run.ok || !run.agentId) return
      const ran: ScheduledAgentRun = { at: run.at, workspaceId: run.workspaceId, agentId: run.agentId }
      const viewed: ScheduledAgentView = { ...agent, lastRun: run, nextRunAt: deps.scheduler.nextRunAt(agent.id) }
      for (const listener of [...runListeners]) {
        try {
          listener(viewed, ran)
        } catch {
          // A listener throwing is its own problem; the others still hear the run.
        }
      }
    },
  }
}

/**
 * The extension-facing registry behind the SDK's `getScheduledAgentsService`:
 * the same service, with every call taking the module id first and scoped to
 * what that module created.
 */
export type ScheduledAgentsModuleRegistry = {
  create(moduleId: string, draft: unknown): Promise<ScheduledAgentWriteResult>
  update(moduleId: string, id: string, draft: unknown): Promise<ScheduledAgentWriteResult>
  remove(moduleId: string, id: string): Promise<{ ok: true } | { ok: false; message: string }>
  list(moduleId: string): Promise<ScheduledAgentView[]>
  runNow(moduleId: string, id: string): ReturnType<ScheduledAgentsService['runNow']>
  onChanged(moduleId: string, listener: (agents: ScheduledAgentView[]) => void): () => void
  onRun(moduleId: string, listener: (agent: ScheduledAgentView, run: ScheduledAgentRun) => void): () => void
}

export function createScheduledAgentsModuleRegistry(
  service: ScheduledAgentsService,
  getModulePermissions: (moduleId: string) => readonly string[] | undefined,
): ScheduledAgentsModuleRegistry {
  // A module's schedule starts chats the way its conversation service's
  // `create` does, so it is held to the same ceilings: its own (`auto`, or
  // `bypass` with `conversation:bypass`), and that of the agent whose tool
  // call into the module is running, which the stored preset is pinned to.
  const capFor =
    (moduleId: string): CapPreset =>
    (preset) =>
      clampToInvoker(lowerToModuleCeiling(preset, getModulePermissions(moduleId)) ?? undefined, invokerCeiling()) ??
      null
  return {
    create: (moduleId, draft) => service.create(draft, { ownerModuleId: moduleId, capPreset: capFor(moduleId) }),
    update: (moduleId, id, draft) =>
      service.update(id, draft, { ownerModuleId: moduleId, capPreset: capFor(moduleId) }),
    remove: (moduleId, id) => service.remove(id, { ownerModuleId: moduleId }),
    list: async (moduleId) => service.list({ ownerModuleId: moduleId }),
    runNow: async (moduleId, id) => {
      const stored = service.list({ ownerModuleId: moduleId }).find((agent) => agent.id === id)
      // Asked during a capped agent's tool call, a run that could start looser
      // than that agent is refused, as the agent's own `schedule.run` is.
      const refused = stored ? refuseScheduledAgentRun(stored.permissionPreset, invokerCeiling()) : null
      if (refused) return { ok: false, message: refused.message }
      return service.runNow(id, { ownerModuleId: moduleId })
    },
    onChanged: (moduleId, listener) =>
      service.onChanged((agents) => listener(agents.filter((agent) => agent.ownerModuleId === moduleId))),
    onRun: (moduleId, listener) =>
      service.onRun((agent, run) => {
        if (agent.ownerModuleId === moduleId) listener(agent, run)
      }),
  }
}

/** A preset lowered to the ceiling of a module with these permissions; null (the person's own default) stays null. */
function lowerToModuleCeiling(
  preset: CliPermissionPreset | null,
  permissions: readonly string[] | undefined,
): CliPermissionPreset | null {
  const ceiling = moduleConversationCeiling(permissions ?? [])
  return preset && isLooserCliPermissionPreset(preset, ceiling) ? ceiling : preset
}

/**
 * The scheduled agent as a run starts it: one an extension made goes no looser
 * than that extension may go now, so a module updated without
 * `conversation:bypass`, or no longer installed, does not keep a `bypass`
 * schedule it was once allowed.
 */
export function withinOwnerModuleCeiling(
  agent: ScheduledAgent,
  getModulePermissions: (moduleId: string) => readonly string[] | undefined,
): ScheduledAgent {
  if (!agent.ownerModuleId) return agent
  const permissionPreset = lowerToModuleCeiling(agent.permissionPreset, getModulePermissions(agent.ownerModuleId))
  return permissionPreset === agent.permissionPreset ? agent : { ...agent, permissionPreset }
}
