import { randomUUID } from 'node:crypto'

import {
  StudioError,
  type StudioClient,
  type ToolCall,
  type ToolDefinition,
} from '../../../packages/client-runtime/src/public'
import type {
  ConversationThread,
  Resident,
  ResidentChatLeave,
  ResidentRoutine,
  ResidentsSettings,
  ResidentsSnapshot,
  ResidentState,
} from '../../../packages/studio-protocol/src/public'
import type { AgentPhaseEvent } from '../../shared/agent-runtime'
import { replyPreviewText } from '../../shared/conversation/replyPreview'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { residentRoutineMessage } from '../../shared/residents'
import type { SecretCipher } from '../platform/secret-cipher'
import type { ResidentAnswer, StudioResidents } from '../rpc/studio-residents'
import type { ResidentsComputerPort } from './computer-port'
import { chatLeavesView, createResidentChats, type ResidentReach } from './chat-tools'
import { createResidentKeys, KEY_TOOLSET, residentKeyView, type ResidentKeysDeps } from './key-tools'
import { followResidents, type ResidentsFollower } from './residents-follow'
import { openResidentsStore, type KeptResident } from './residents-store'
import { checkRoutineSchedule, createRoutineTimer, nextRoutineRun, type RoutineTimerClock } from './routine-schedule'
import { ROUTINE_TOOLSET, routineTools } from './routine-tools'

// The person's long-lived agents, as the desktop's server keeps them
// (docs/design/long-lived-agents.md): who they are and when their routines
// run, in a file here, and how they are doing, read from the server in their
// container while it runs. The container is woken only for something that needs
// it: a new agent, a chat that is opened, a routine that is due.
//
// While they are off, or a policy does not allow them, nobody is listed,
// nothing is run and the container is stopped. The records stay.

export type ResidentsServiceDeps = {
  computer: ResidentsComputerPort
  /** `residents.json` in the server's data directory. */
  storePath: string
  /** Read each time that it matters, from the policy and the launch settings. */
  availability(): ResidentsSnapshot['availability']
  model(): ResidentsSettings['model']
  /**
   * An agent began to work, needs the person, or rests: the shell's phase
   * event, as for a chat on another server of this desktop's. None is a turn's
   * end, so an agent that finishes raises no banner, and one that needs the
   * person does.
   */
  onPhase?(event: AgentPhaseEvent): void
  /** What seals the keys that the person gives them; null where there is nothing to seal with. */
  cipher: SecretCipher | null
  /** Whether they may work with the person's other chats, by the switch and the policy, read at every call. */
  workWithChats(): 'on' | 'off' | 'policy'
  /** What this desktop's own tools reach; null where there is no gateway to ask. */
  reach: ResidentReach | null
  /** The web, for the requests that are made with those keys. */
  fetch?: ResidentKeysDeps['fetch']
  log?(message: string): void
  clock?: RoutineTimerClock
}

export type ResidentsService = StudioResidents & {
  /** Begin: the routines that came due while the desktop was off run now. */
  start(): void
  /** The switch may have changed. */
  availabilityChanged(): void
  /** The computer woke from sleep: whatever came due in it runs now. */
  wokeUp(): void
  /** The environment id of the server in the agents' container, once it is known. */
  environmentId(): string | null
  /** Let go of the container's server and the timer. Settles once the records are written. */
  close(): Promise<void>
}

/** The longest line that the list is given. */
const LINE_MAX_CHARS = 200

const REAL_CLOCK: RoutineTimerClock = {
  now: Date.now,
  setTimer: (callback, ms) => setTimeout(callback, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

type Refused = Extract<ResidentAnswer<never>, { ok: false }>
const refused = (code: Refused['error']['code'], message: string): Refused => ({ ok: false, error: { code, message } })

function stateOfThread(thread: ConversationThread): ResidentState {
  if (thread.phase === 'waiting_for_approval' || thread.phase === 'waiting_for_input') return 'needs-you'
  if (thread.phase === 'running' || thread.phase === 'starting' || thread.workingSince !== undefined) return 'working'
  return thread.phase === 'failed' ? 'failed' : 'idle'
}

/** What a state is to the shell. */
const phaseOf = (state: ResidentState): 'thinking' | 'awaiting_input' | 'idle' =>
  state === 'working' ? 'thinking' : state === 'needs-you' ? 'awaiting_input' : 'idle'

export async function createResidentsService(deps: ResidentsServiceDeps): Promise<ResidentsService> {
  const words = copy.server.residents
  const clock = deps.clock ?? REAL_CLOCK
  const log = deps.log ?? (() => undefined)
  const { computer } = deps
  const store = await openResidentsStore(deps.storePath, log)
  const { record } = store
  const listeners = new Set<(snapshot: ResidentsSnapshot) => void>()

  /** Whether the agents are on, as last acted on; null before the start. */
  let active: boolean | null = null
  let closed = false
  /** `offered` settles once the server in the container has this desktop's tools, or has refused them. */
  let followed: { client: StudioClient; follower: ResidentsFollower; offered: Promise<unknown> } | null = null
  /** How each chat is doing, by resident, while the container runs. */
  const states = new Map<string, ResidentState>()
  /** The agents whose chat is being made or found now. */
  const ensuring = new Map<string, Promise<ResidentAnswer<{ resident: Resident }>>>()
  /** The agents without a chat whose last try at one failed. */
  const failed = new Set<string>()
  /** The routines whose run is on its way to the chat. */
  const running = new Set<string>()
  const phases = new Map<string, AgentPhaseEvent['phase']>()

  const isOn = (): boolean => !closed && deps.availability() === 'on'
  const residentBy = (id: string) => record.residents.find((resident) => resident.id === id)
  const routineBy = (id: string) => record.routines.find((routine) => routine.id === id)

  const residentOfChat = (chat: { workspaceId: string | null; agentId: string }) =>
    record.residents.find(
      (resident) => resident.chat?.workspaceId === chat.workspaceId && resident.chat.agentId === chat.agentId,
    )

  /** The agent whose chat a call came from, as the container's server proved it; null for any other chat. */
  async function residentOf(chat: NonNullable<ToolCall['conversation']>): Promise<string | null> {
    const known = (): string | null => residentOfChat(chat)?.id ?? null
    // A new agent may call before this desktop has heard which chat is its own.
    if (!known()) await Promise.all(ensuring.values())
    return known()
  }

  /** Put the person's answer in an agent's chat. */
  function tell(id: string, message: string): void {
    void deliver(id, randomUUID(), () => message)
      .catch(errorMessage)
      .then((problem) => {
        if (problem) log(`An agent was not told what the person answered: ${problem}`)
      })
  }

  const keys = createResidentKeys({
    cipher: deps.cipher,
    residentOf: async (chat) => {
      const id = await residentOf(chat)
      return isOn() ? id : null
    },
    keysOf: (id) => residentBy(id)?.keys ?? null,
    setKeys(id, next) {
      const resident = residentBy(id)
      if (!resident) return
      resident.keys = next
      saved()
    },
    tell,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  })
  const chats =
    deps.reach &&
    createResidentChats({
      reach: deps.reach,
      availability: deps.workWithChats,
      residentOf: async (chat) => {
        const id = await residentOf(chat)
        return (isOn() && id !== null && residentBy(id)) || null
      },
      ownEnvironmentId: () => record.environmentId,
      leavesOf: (id) => residentBy(id)?.chats ?? null,
      setLeaves(id, next) {
        const resident = residentBy(id)
        if (!resident) return
        resident.chats = next
        saved()
      },
      tell,
      now: clock.now,
    })

  // ── What clients are told ─────────────────────────────────────────────────

  /** The chats that a client is told of. While the switch is off, a question about one has nothing to decide. */
  const chatsOf = (resident: KeptResident): ResidentChatLeave[] =>
    chatLeavesView(resident.chats).filter((leave) => leave.state === 'allowed' || deps.workWithChats() === 'on')

  /** What it needs the person for: what the server in the container says, or a key or a yes that waits here. */
  function needsOf(resident: KeptResident): string | null {
    const help = followed?.follower.helpOf(resident.id) ?? null
    if (help !== null) return help
    const key = resident.keys.find((each) => each.state === 'waiting')
    if (key) return key.title
    const leave = chatsOf(resident).find((each) => each.state === 'waiting')
    return leave ? words.mayItWrite(leave.title) : null
  }

  function stateOf(resident: KeptResident): ResidentState {
    if (!resident.chat && failed.has(resident.id)) return 'failed'
    if (needsOf(resident) !== null) return 'needs-you'
    return followed ? (states.get(resident.id) ?? 'idle') : 'asleep'
  }

  function viewOf(resident: KeptResident): Resident {
    const { job: _job, seenAt, keys: held, chats: _chats, ...kept } = resident
    return {
      ...kept,
      state: stateOf(resident),
      needs: needsOf(resident),
      unread: resident.lastAt !== null && resident.lastAt > seenAt,
      ...(keys.available() ? { keys: held.map(residentKeyView) } : {}),
      ...(chats ? { chats: chatsOf(resident) } : {}),
    }
  }

  function routineView(routine: ResidentRoutine): ResidentRoutine {
    const { nextAt } = routine
    // While its run is on its way, the time that it is due next is the one after.
    const next = running.has(routine.id) && nextAt !== null ? nextRoutineRun(routine.schedule, clock.now()) : nextAt
    return { ...routine, nextAt: next }
  }

  function snapshot(): ResidentsSnapshot {
    const availability = deps.availability()
    if (availability !== 'on')
      return { availability, residents: [], routines: [], computer: { state: 'none', steps: [], problem: null } }
    return {
      availability,
      residents: record.residents.map(viewOf),
      routines: record.routines.map(routineView),
      computer: computer.state(),
      ...(chats ? { workWithChats: deps.workWithChats() } : {}),
    }
  }

  let told = JSON.stringify(snapshot())
  function changed(): void {
    if (closed) return
    tellPhases()
    const now = snapshot()
    const text = JSON.stringify(now)
    if (text === told) return
    told = text
    for (const listener of [...listeners]) listener(now)
  }
  function saved(): void {
    store.save()
    changed()
  }

  function tellPhases(): void {
    for (const resident of record.residents) {
      if (!resident.chat) continue
      const previousPhase = phases.get(resident.id) ?? 'idle'
      const phase = phaseOf(stateOf(resident))
      if (phase === previousPhase) continue
      phases.set(resident.id, phase)
      tellPhase(resident.name, resident.chat, phase, previousPhase)
    }
  }

  function tellPhase(
    title: string,
    chat: NonNullable<Resident['chat']>,
    phase: AgentPhaseEvent['phase'],
    previousPhase: AgentPhaseEvent['phase'],
  ): void {
    deps.onPhase?.({
      workspaceId: chat.workspaceId,
      agentId: chat.agentId,
      executionId: null,
      phase,
      previousPhase,
      event: null,
      turnEnd: false,
      turnFailure: false,
      ts: clock.now(),
      pendingWakeupAt: null,
      machineChat: { environmentId: chat.environmentId, title },
    })
  }

  /**
   * An agent took another step of its work. The shell is told again that it
   * works, because keep-awake lets go of a chat that has said nothing for a
   * while (`STALE_AGENT_MS`). One that waits for the person is left as waiting.
   */
  function stillWorking(chat: { workspaceId: string | null; agentId: string }): void {
    const resident = residentOfChat(chat)
    if (resident?.chat && phases.get(resident.id) === 'thinking')
      tellPhase(resident.name, resident.chat, 'thinking', 'thinking')
  }

  // ── The container, while it runs ──────────────────────────────────────────

  function readChats(threads: ConversationThread[]): void {
    let moved = false
    for (const resident of record.residents) {
      const { chat } = resident
      const thread =
        chat && threads.find((each) => each.workspaceId === chat.workspaceId && each.agentId === chat.agentId)
      if (!thread) continue
      states.set(resident.id, stateOfThread(thread))
      const lastLine = replyPreviewText(thread.lastAssistantText ?? '').slice(0, LINE_MAX_CHARS)
      const next = {
        // The list leaves the reply out once the person has written again, and the last one still stands.
        lastLine: lastLine || resident.lastLine,
        lastAt: thread.lastTurnEndedAt ?? resident.lastAt,
        // Looking at the chat on any device is seeing it.
        seenAt: Math.max(resident.seenAt, thread.lastVisitedAt ?? 0),
      }
      if (next.lastLine !== resident.lastLine || next.lastAt !== resident.lastAt || next.seenAt !== resident.seenAt) {
        Object.assign(resident, next)
        moved = true
      }
    }
    if (moved) store.save()
    changed()
  }

  function disconnect(): void {
    followed?.follower.stop()
    followed = null
    states.clear()
  }

  const followChats = (): void =>
    followed?.follower.setResidents(record.residents.flatMap((resident) => (resident.chat ? [resident.id] : [])))

  /** Follow the server in the container on the connection there is now, or let go of the one that ended. */
  function connect(): void {
    const client = isOn() ? computer.client() : null
    const open = client && client.state !== 'closed' ? client : null
    if (open !== (followed?.client ?? null)) {
      disconnect()
      if (open) {
        // Every chat there may see them. The tools tell the agents apart.
        const offer = (name: string, tools: ToolDefinition[]) =>
          open.tools
            .offer({ name, reach: 'all', tools })
            .catch((error: unknown) => log(`The ${name} tools were not offered: ${errorMessage(error)}`))
        followed = {
          client: open,
          offered: Promise.all([
            offer(ROUTINE_TOOLSET, tools),
            ...(keys.available() ? [offer(KEY_TOOLSET, keys.tools)] : []),
            // Offered while the switch is off too: a refusal then tells the agent where the person can turn it on.
            ...[...(chats?.toolsets() ?? [])].map(([name, offered]) => offer(name, offered)),
          ]),
          follower: followResidents(open, { chats: readChats, help: changed, working: stillWorking, log }),
        }
        followChats()
        const ended = (): void => {
          if (followed?.client !== open) return
          disconnect()
          changed()
        }
        open.closed.then(ended, ended)
        void forgetDeleted()
      }
    }
    changed()
  }

  /** Delete, in the container, what is left there of the agents that were deleted while it slept. */
  async function forgetDeleted(): Promise<void> {
    const client = followed?.client
    if (!client) return
    for (const id of [...record.forget]) {
      // Its chat is being made at this moment: it is forgotten once that is done.
      if (ensuring.has(id)) continue
      try {
        await client.request('resident.forget', { commandId: randomUUID(), id })
      } catch (error) {
        if (!(error instanceof StudioError && error.code === 'not_found')) {
          log(`A deleted agent was not removed from the agents' computer: ${errorMessage(error)}`)
          continue
        }
      }
      record.forget = record.forget.filter((each) => each !== id)
      store.save()
    }
  }

  async function makeChat(id: string): Promise<ResidentAnswer<{ resident: Resident }>> {
    const woken = await computer
      .wake()
      .catch((error: unknown) => ({ ok: false as const, message: errorMessage(error) }))
    if (!isOn()) {
      // Turned off while it was starting.
      if (woken.ok && !closed) await stopComputer()
      return off()
    }
    if (!woken.ok) return refused('unavailable', woken.message)
    record.environmentId = woken.environmentId
    connect()
    // Before the chat starts, so that it is not first offered to take a key into the container.
    await followed?.offered
    const client = followed?.client
    if (!client) return refused('unavailable', words.computerDidNotAnswer)
    const resident = residentBy(id)
    if (!resident) return refused('not_found', words.noSuchAgent)
    const model = deps.model()
    try {
      const chat = await client.request('resident.chat', {
        commandId: randomUUID(),
        id,
        name: resident.name,
        ...(resident.job ? { job: resident.job } : {}),
        ...(model ? { model } : {}),
      })
      if (!residentBy(id)) return refused('not_found', words.noSuchAgent)
      resident.chat = { environmentId: woken.environmentId, workspaceId: chat.workspaceId, agentId: chat.agentId }
    } catch (error) {
      return refused('unavailable', words.chatDidNotOpen(resident.name, errorMessage(error)))
    }
    failed.delete(id)
    followChats()
    followed?.follower.readSoon()
    saved()
    return { ok: true, result: { resident: viewOf(resident) } }
  }

  /** Wake the container and find the agent's chat in it, or make it. Calls made at once share one try. */
  function ensureChat(id: string): Promise<ResidentAnswer<{ resident: Resident }>> {
    const known = ensuring.get(id)
    if (known) return known
    const trying = makeChat(id).then((answer) => {
      ensuring.delete(id)
      if (!answer.ok && isOn() && residentBy(id)) failed.add(id)
      if (record.forget.includes(id)) void forgetDeleted()
      changed()
      return answer
    })
    ensuring.set(id, trying)
    return trying
  }

  const stopComputer = (): Promise<void> =>
    computer.stop().catch((error: unknown) => log(`The agents' computer was not stopped: ${errorMessage(error)}`))

  // ── Routines ──────────────────────────────────────────────────────────────

  const timer = createRoutineTimer(clock, runDue)
  function arm(): void {
    if (active && !closed)
      timer.arm(record.routines.map((routine) => (running.has(routine.id) ? null : routine.nextAt)))
  }

  function runDue(): void {
    if (!isOn()) return
    const now = clock.now()
    for (const routine of record.routines)
      if (routine.nextAt !== null && routine.nextAt <= now && !running.has(routine.id))
        // The id names the time that was due. A run that a quit cut short is
        // sent again under the same id, and the chat takes it once.
        void run(routine, `routine:${routine.id}:${routine.nextAt}`, false)
    arm()
    changed()
  }

  /**
   * Put a message in an agent's chat, once its container is awake. Null once it
   * is there, or why not; undefined when it is no longer wanted by then.
   */
  async function deliver(
    residentId: string,
    commandId: string,
    messageNow: () => string | undefined,
  ): Promise<string | null | undefined> {
    const opened = await ensureChat(residentId)
    const message = messageNow()
    if (!isOn() || message === undefined) return undefined
    if (!opened.ok) return opened.error.message
    const client = followed?.client
    const chat = opened.result.resident.chat
    if (!client || !chat) return words.computerDidNotAnswer
    try {
      // Always queued: it is answered once the chat holds the message, where a
      // plain send is answered only when its turn ends. A chat at rest takes a
      // held message at once, and one that is working takes it after its turn.
      await client.request('conversation.send', {
        key: { workspaceId: chat.workspaceId, agentId: chat.agentId },
        commandId,
        message,
        queue: true,
      })
      return null
    } catch (error) {
      return errorMessage(error)
    }
  }

  async function run(routine: ResidentRoutine, commandId: string, asked: boolean): Promise<void> {
    running.add(routine.id)
    const at = clock.now()
    const problem = await deliver(routine.residentId, commandId, () => {
      const current = routineBy(routine.id)
      return current && (asked || current.pausedAt === null)
        ? residentRoutineMessage(current.title, current.prompt)
        : undefined
    }).catch(errorMessage)
    running.delete(routine.id)
    // A quit in the middle records nothing, so the run is still due at the next start.
    if (closed) return
    const current = routineBy(routine.id)
    if (current) {
      if (problem !== undefined)
        current.lastRun = { at, ok: problem === null, ...(problem === null ? {} : { message: problem }) }
      // Every time that passed until now is covered by this one run.
      const now = clock.now()
      if (current.nextAt !== null && current.nextAt <= now) current.nextAt = nextRoutineRun(current.schedule, now)
    }
    saved()
    arm()
  }

  // ── On and off ────────────────────────────────────────────────────────────

  function apply(): void {
    if (closed) return
    const on = isOn()
    if (on !== active) {
      active = on
      if (on) {
        const now = clock.now()
        for (const routine of record.routines)
          if (routine.pausedAt === null) routine.nextAt ??= nextRoutineRun(routine.schedule, now)
      } else {
        timer.clear()
        // As with a pause, the times that pass while they are off are not made up.
        for (const routine of record.routines) routine.nextAt = null
        const { state } = computer.state()
        if (state === 'running' || state === 'starting' || state === 'making') void stopComputer()
      }
      if (record.routines.length > 0) store.save()
    }
    connect()
    arm()
  }

  function off(): Refused {
    return refused('unavailable', deps.availability() === 'policy' ? words.policy : words.off)
  }

  /** Carry out a command, or refuse it in words while the agents are off. */
  const whenOn = async <R>(work: () => ResidentAnswer<R> | Promise<ResidentAnswer<R>>): Promise<ResidentAnswer<R>> => {
    if (!isOn()) return off()
    const answer = await work()
    // Answered once it is kept, so that nothing a person was told is lost.
    await store.settled()
    return answer
  }
  const withResident = <R>(
    id: string,
    work: (resident: KeptResident) => ResidentAnswer<R> | Promise<ResidentAnswer<R>>,
  ) =>
    whenOn<R>(() => {
      const resident = residentBy(id)
      return resident ? work(resident) : refused('not_found', words.noSuchAgent)
    })
  const withRoutine = <R>(id: string, work: (routine: ResidentRoutine) => ResidentAnswer<R>) =>
    whenOn<R>(() => {
      const routine = routineBy(id)
      return routine ? work(routine) : refused('not_found', words.noSuchRoutine)
    })
  const done = { ok: true as const, result: {} as Record<string, never> }

  const answeredKey = (answer: Awaited<ReturnType<typeof keys.save>>): ResidentAnswer<Record<string, never>> =>
    answer.ok ? done : refused(answer.code, answer.message)

  const answeredChat = (
    answer: { ok: true } | { ok: false; code: 'not_found'; message: string } | undefined,
  ): ResidentAnswer<Record<string, never>> =>
    !answer ? refused('unavailable', words.noOtherChatsHere) : answer.ok ? done : refused(answer.code, answer.message)

  const service: ResidentsService = {
    snapshot,
    onChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    create: ({ name, look, painting, job }) =>
      whenOn(() => {
        const now = clock.now()
        const resident: KeptResident = {
          id: randomUUID(),
          name,
          look,
          painting,
          createdAt: now,
          job: job ?? null,
          chat: null,
          lastLine: null,
          lastAt: null,
          seenAt: now,
          keys: [],
          chats: [],
        }
        record.residents.push(resident)
        saved()
        // It is listed at once, and its chat is made behind that.
        void ensureChat(resident.id).then((answer) => {
          if (!answer.ok) log(`A new agent's chat was not made: ${answer.error.message}`)
        })
        return { ok: true, result: { resident: viewOf(resident) } }
      }),
    update: ({ id, name, look, painting }) =>
      withResident(id, (resident) => {
        if (name !== undefined) resident.name = name
        if (look !== undefined) resident.look = look
        if (painting !== undefined) resident.painting = painting
        saved()
        return { ok: true, result: { resident: viewOf(resident) } }
      }),
    delete: (id) =>
      withResident(id, ({ name, chat }) => {
        // The shell counts it as working until it hears otherwise, and nothing speaks for it once it is gone.
        const phase = phases.get(id) ?? 'idle'
        if (chat && phase !== 'idle') tellPhase(name, chat, 'idle', phase)
        record.residents = record.residents.filter((resident) => resident.id !== id)
        record.routines = record.routines.filter((routine) => routine.residentId !== id)
        record.forget.push(id)
        states.delete(id)
        failed.delete(id)
        phases.delete(id)
        followChats()
        saved()
        arm()
        void forgetDeleted()
        return done
      }),
    open: (id) => withResident(id, () => ensureChat(id)),
    seen: (id) =>
      withResident(id, (resident) => {
        // The container's clock may be a little ahead of this one.
        resident.seenAt = Math.max(clock.now(), resident.lastAt ?? 0)
        saved()
        return done
      }),
    saveRoutine: ({ id, residentId, title, prompt, schedule }) =>
      withResident(residentId, () => {
        const known = id === undefined ? null : routineBy(id)
        if (known === undefined || (known && known.residentId !== residentId))
          return refused('not_found', words.noSuchRoutine)
        const checked = checkRoutineSchedule(schedule, clock.now())
        if (!checked.ok) return refused('invalid_params', checked.message)
        const routine: ResidentRoutine = known ?? {
          id: randomUUID(),
          residentId,
          title,
          prompt,
          schedule: checked.schedule,
          pausedAt: null,
          nextAt: checked.nextAt,
          lastRun: null,
        }
        if (known) {
          const same =
            known.schedule.cron === checked.schedule.cron && known.schedule.timezone === checked.schedule.timezone
          Object.assign(known, { title, prompt, schedule: checked.schedule })
          if (!same && known.pausedAt === null) known.nextAt = checked.nextAt
        } else record.routines.push(routine)
        saved()
        arm()
        return { ok: true, result: { routine: routineView(routine) } }
      }),
    pauseRoutine: (id, paused) =>
      withRoutine(id, (routine) => {
        if (paused !== (routine.pausedAt !== null)) {
          const now = clock.now()
          routine.pausedAt = paused ? now : null
          routine.nextAt = paused ? null : nextRoutineRun(routine.schedule, now)
          saved()
          arm()
        }
        return { ok: true, result: { routine: routineView(routine) } }
      }),
    // Answered at once, because the container may take minutes to start. How it went is the routine's last run.
    runRoutine: (id) =>
      withRoutine(id, (routine) => {
        if (running.has(id)) return refused('conflict', words.alreadyStarting)
        void run(routine, `routine:${id}:${randomUUID()}`, true)
        changed()
        return done
      }),
    deleteRoutine: (id) =>
      withRoutine(id, () => {
        record.routines = record.routines.filter((routine) => routine.id !== id)
        saved()
        arm()
        return done
      }),
    saveKey: (id, name, value) => withResident(id, async () => answeredKey(await keys.save(id, name, value))),
    forgetKey: (id, name) => withResident(id, () => answeredKey(keys.forget(id, name))),
    allowChat: (id, chat) => withResident(id, () => answeredChat(chats?.allow(id, chat))),
    forbidChat: (id, chat) => withResident(id, () => answeredChat(chats?.forbid(id, chat))),
    checkComputer: () => (isOn() ? computer.check() : Promise.resolve({ problem: null })),
    deleteComputer: () =>
      whenOn(async () => {
        const answer = await computer
          .delete()
          .catch((error: unknown) => ({ ok: false as const, message: errorMessage(error) }))
        if (!answer.ok) return refused('unavailable', answer.message)
        // Their chats went with it. They stay, and each starts afresh when it is next opened.
        for (const resident of record.residents) Object.assign(resident, { chat: null, lastLine: null, lastAt: null })
        record.forget = []
        record.environmentId = null
        phases.clear()
        disconnect()
        store.save()
        connect()
        return done
      }),
    start: apply,
    availabilityChanged() {
      if (active !== null) apply()
    },
    wokeUp() {
      if (active) runDue()
    },
    environmentId: () => record.environmentId,
    close() {
      closed = true
      stopHearing()
      timer.clear()
      disconnect()
      listeners.clear()
      return store.settled()
    },
  }

  const tools = routineTools({
    saveRoutine: service.saveRoutine,
    pauseRoutine: service.pauseRoutine,
    deleteRoutine: service.deleteRoutine,
    routinesOf: (id) => (isOn() ? record.routines.filter((routine) => routine.residentId === id).map(routineView) : []),
    residentOf,
  })
  const stopHearing = computer.onChanged(() => {
    if (active !== null) connect()
  })
  return service
}
