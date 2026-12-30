import { randomUUID } from 'node:crypto'

import {
  STUDIO_PROJECT_ROUTINE_ABOUT_MAX_CHARS,
  STUDIO_PROJECT_ROUTINES_MAX,
  type StudioProjectRoutine,
} from '../../../packages/studio-protocol/src/public'
import { launchingAgentOf } from '../../main/agent-launch-notices'
import { copy } from '../../shared/copy'
import type { McpToolRegistration } from '../../shared/modules/mcp-tools'
import { schedulesRefusal } from '../policy/schedules-policy'
import { createRoutineBook, settleRoutineTimes, type KeptRoutine } from '../residents/routine-book'
import { REAL_CLOCK, type RoutineTimerClock } from '../residents/routine-schedule'
import { ROUTINE_TOOLSET, routineTools, type RoutineToolsDeps } from '../residents/routine-tools'
import type { KeptProject } from './projects-store'

// The routines of the projects on this server: what a project's agent does at
// set times. The project's own file keeps them. When they are due, how close
// together they may be and the tools that change them are what the long-lived
// agents have (residents/routine-*.ts).
//
// A routine that is due is a message to the project's chat, sent by BuildDog.
// It never goes into a turn or over an open question: it waits until the chat
// is free, and counts as due until the chat has it. So the times that pass
// while the agent is busy, the computer sleeps or the app is closed come to one
// run, as soon as it can be, and a restart loses none.

type Chat = { workspaceId: string; agentId: string }

export type ProjectRoutineChats = {
  /** Whether the chat cannot take a message now: a turn, a question, words that wait, a used-up plan. */
  busy(chat: Chat): boolean
  /** Send BuildDog's own message. Answered once the chat has it, or with why not; `busy` for one that has just begun a turn. */
  send(
    chat: Chat,
    message: string,
    commandId: string,
  ): Promise<{ ok: true } | { ok: false; code?: string; message: string }>
}

export type ProjectRoutinesDeps = {
  chats: ProjectRoutineChats
  projects(): readonly KeptProject[]
  /** The chat of a project's agent: null when it has none, `pending` while its record is not there yet. */
  chatOf(project: KeptProject): Chat | 'pending' | null
  /** Put other routines in a project, and answer once they are written. */
  setRoutines(projectId: string, routines: KeptRoutine[]): Promise<void>
  /** A routine was changed in place: write its project, and tell the clients. */
  saved(projectId: string): Promise<void>
  changed(): void
  clock?: RoutineTimerClock
}

export type ProjectRoutines = ReturnType<typeof createProjectRoutines>

/** After something happened in a chat, before it is looked at again: the runtime lets go of a turn just after it says so. */
const SETTLE_MS = 1_500
/** A chat that says nothing is looked at again after this: a plan's limit ends without a word. */
const LOOK_AGAIN_MS = 60_000

export function createProjectRoutines(deps: ProjectRoutinesDeps) {
  const words = copy.server.projects.routines
  const clock = deps.clock ?? REAL_CLOCK
  let started = false
  let closed = false
  /** The last message on its way to each project, so that two that are due at once go one after the other. */
  const lines = new Map<string, Promise<unknown>>()
  /** What waits for a project's chat to be free. */
  const waiting = new Map<string, { look(): void; soon: unknown; later: unknown }>()

  const projectOf = (routine: KeptRoutine) =>
    deps.projects().find((project) => project.routines.some((each) => each.id === routine.id))
  const projectBy = (id: string) => deps.projects().find((project) => project.id === id)

  const book = createRoutineBook<KeptRoutine>({
    clock,
    routines: () => deps.projects().flatMap((project) => project.routines),
    isOn: () => started && !closed,
    keepsTime: () => started && !closed,
    closed: () => closed,
    deliver: (routine, commandId, messageNow) => {
      const project = projectOf(routine)
      if (!project) return Promise.resolve(undefined)
      const mine = (lines.get(project.id) ?? Promise.resolve()).then(() => deliver(project.id, commandId, messageNow))
      lines.set(
        project.id,
        mine.catch(() => undefined),
      )
      return mine
    },
    saved: (routine) => {
      const project = projectOf(routine)
      if (project) void deps.saved(project.id)
    },
    changed: deps.changed,
  })

  async function deliver(projectId: string, commandId: string, messageNow: () => string | undefined) {
    for (;;) {
      const project = projectBy(projectId)
      const message = messageNow()
      if (closed || !project || message === undefined) return undefined
      const chat = deps.chatOf(project)
      if (!chat) return words.noChat
      if (chat !== 'pending' && !deps.chats.busy(chat)) {
        const sent = await deps.chats.send(chat, message, commandId)
        if (sent.ok) return null
        if (sent.code !== 'busy') return sent.message
      }
      await freed(projectId)
    }
  }

  function freed(projectId: string): Promise<void> {
    return new Promise((resolve) => {
      const entry = {
        look() {
          waiting.delete(projectId)
          clock.clearTimer(entry.later)
          if (entry.soon !== null) clock.clearTimer(entry.soon)
          resolve()
        },
        soon: null as unknown,
        later: null as unknown,
      }
      entry.later = clock.setTimer(() => entry.look(), LOOK_AGAIN_MS)
      waiting.set(projectId, entry)
    })
  }

  const refused = (code: 'not_found' | 'invalid_params' | 'unavailable', message: string) =>
    ({ ok: false, error: { code, message } }) as const
  const done = { ok: true as const, result: {} as Record<string, never> }

  const saveRoutine: RoutineToolsDeps['saveRoutine'] = async (projectId, { id, ...chosen }) => {
    const project = projectBy(projectId)
    if (!project) return refused('not_found', copy.server.projects.noSuchProject)
    const known = id === undefined ? null : project.routines.find((each) => each.id === id)
    if (known === undefined) return refused('not_found', words.noSuchRoutine)
    const off = schedulesRefusal()
    if (off) return refused('unavailable', off)
    if (!known && project.routines.length >= STUDIO_PROJECT_ROUTINES_MAX)
      return refused('invalid_params', words.tooMany(STUDIO_PROJECT_ROUTINES_MAX))
    const checked = book.choose(known, chosen)
    if (!checked.ok) return refused('invalid_params', checked.message)
    const routine: KeptRoutine = known
      ? Object.assign(known, checked.fields)
      : { id: randomUUID(), ...checked.fields, pausedAt: null, lastRun: null }
    await (known ? deps.saved(projectId) : deps.setRoutines(projectId, [...project.routines, routine]))
    book.arm()
    return { ok: true, result: { routine: book.view(routine) } }
  }
  const pauseRoutine: RoutineToolsDeps['pauseRoutine'] = async (projectId, id, paused) => {
    const routine = projectBy(projectId)?.routines.find((each) => each.id === id)
    if (!routine) return refused('not_found', words.noSuchRoutine)
    const off = paused ? null : schedulesRefusal()
    if (off) return refused('unavailable', off)
    book.pause(routine, paused)
    // What waited for the chat finds out that it is not wanted any more.
    waiting.get(projectId)?.look()
    await deps.saved(projectId)
    return { ok: true, result: { routine: book.view(routine) } }
  }
  const deleteRoutine: RoutineToolsDeps['deleteRoutine'] = async (projectId, id) => {
    const project = projectBy(projectId)
    if (!project?.routines.some((each) => each.id === id)) return refused('not_found', words.noSuchRoutine)
    await deps.setRoutines(
      projectId,
      project.routines.filter((each) => each.id !== id),
    )
    waiting.get(projectId)?.look()
    book.arm()
    return done
  }

  return {
    /** Begin: what came due while the server was off runs now, once each. */
    start(): void {
      if (started || closed) return
      started = true
      for (const project of deps.projects())
        if (settleRoutineTimes(project.routines, clock.now())) void deps.saved(project.id)
      book.runDue()
    },
    /** The computer woke: a timer stands still while it sleeps. */
    wokeUp: () => book.runDue(),
    /** Something happened in a project's chat, or the project is gone. */
    moved(projectId: string): void {
      const entry = waiting.get(projectId)
      if (entry) entry.soon ??= clock.setTimer(() => entry.look(), SETTLE_MS)
    },
    /** A project's routines as a client is told of them. */
    viewOf: ({ routines }: KeptProject): StudioProjectRoutine[] =>
      routines.map((routine) => {
        const { prompt, ...view } = book.view(routine)
        return {
          ...view,
          about: prompt.slice(0, STUDIO_PROJECT_ROUTINE_ABOUT_MAX_CHARS),
          ...(book.isRunning(routine.id) ? { waiting: true as const } : {}),
        }
      }),
    routinesOf: (projectId: string): KeptRoutine[] =>
      (projectBy(projectId)?.routines ?? []).map((each) => book.view(each)),
    saveRoutine,
    pauseRoutine,
    deleteRoutine,
    close(): void {
      closed = true
      book.clear()
      for (const entry of [...waiting.values()]) entry.look()
    },
  }
}

/** `routine.*`: the tools that a project's agent keeps its routines with. A thread is refused, as any other chat is. */
export function createProjectRoutineTools(deps: {
  routines: Pick<ProjectRoutines, 'routinesOf' | 'saveRoutine' | 'pauseRoutine' | 'deleteRoutine'>
  projectOf(chat: Chat): { id: string } | null
}): McpToolRegistration[] {
  const { routinesOf, saveRoutine, pauseRoutine, deleteRoutine } = deps.routines
  const tools = routineTools({
    ownerOf: async ({ workspaceId, agentId }) => (workspaceId && deps.projectOf({ workspaceId, agentId })?.id) || null,
    routinesOf,
    saveRoutine,
    pauseRoutine,
    deleteRoutine,
    notYours: copy.server.projects.onlyItsAgent,
  })
  return tools.map(({ name, handler, ...tool }) => ({
    ...tool,
    name: `${ROUTINE_TOOLSET}.${name}`,
    // As the project's other tools: it changes nothing but the project's own list, and only for its own agent.
    mutates: false,
    handler: async (input, context) => handler(input, { conversation: launchingAgentOf(context) }),
  }))
}
