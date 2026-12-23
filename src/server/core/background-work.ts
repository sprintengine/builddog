import type { StudioEnvironmentWork } from '../../../packages/studio-protocol/src/environment-access'
import { scheduledAgentTitle } from '../../shared/scheduled-agents'
import type { StudioCore } from './studio-core'

// The work a Studio server does on its own, with no client and no chat
// working: schedules with a run to come, pull request watches, messages kept
// to send later, resumes after a usage limit, compactions due before a chat's
// prompt cache expires, and shells open in its terminals. A server that stops
// ends it.
//
// A compaction due holds a server for at most the hour that the cache lives.
// Its timer lives in memory, and a server started again holds no session to
// set it for, so a server stopped before then never compacts the chat.
//
// A shell counts while it is open, whether or not a command runs in it: the
// terminal runtime cannot tell a shell at its prompt from one running a quiet
// command (a sleep, a wait on input), so closing the terminal is what lets the
// server stop.
//
// What a detached server's idle rule counts as work (bootstrap/headless.ts),
// so an SSH machine's server is not stopped under its schedules or its
// shells; what a chat's container counts before it is stopped
// (main/environments/container/chat-container-rest.ts); and what the
// desktop's quit question names (app-lifecycle.ts), so stopping them is never
// silent.

/** What a Studio does on its own; the protocol's `environment.work` answers it with whether a chat works. */
export type BackgroundWork = Omit<StudioEnvironmentWork, 'working'>

type BackgroundWorkCore = Pick<
  StudioCore,
  'scheduledAgents' | 'pullRequests' | 'scheduledMessages' | 'usageLimitResumes' | 'autoCompact' | 'agentTerminals'
>

export function backgroundWorkOf(core: BackgroundWorkCore): BackgroundWork {
  const schedules = core.scheduledAgents.upcoming().map((agent) => ({
    id: agent.id,
    title: scheduledAgentTitle(agent.prompt, agent.name),
    nextRunAt: agent.nextRunAt as number,
  }))
  const watches = core.pullRequests.record.watches().map((watched) => {
    const entry = core.pullRequests.record
      .forConversation(watched.conversation)
      .find((candidate) => candidate.url === watched.url)
    return { url: watched.url, title: entry ? entry.title || `#${entry.number}` : watched.url }
  })
  const messages = core.scheduledMessages
    .state()
    .messages.filter((message) => !message.failure && !message.onHold).length
  const resumes = core.usageLimitResumes.state().notices.filter((notice) => notice.resumeAt !== null).length
  const terminals = (core.agentTerminals?.list() ?? []).filter(
    (session) => session.kind === 'terminal' && session.processAlive,
  ).length
  return { schedules, watches, messages, resumes, compactions: core.autoCompact.armed(), terminals }
}

export function hasBackgroundWork(work: BackgroundWork): boolean {
  return (
    work.schedules.length > 0 ||
    work.watches.length > 0 ||
    work.messages > 0 ||
    work.resumes > 0 ||
    work.compactions > 0 ||
    work.terminals > 0
  )
}

/** A background work summary as another process sends it (`environment.work`); null when it is not one. */
export function parseBackgroundWork(value: unknown): BackgroundWork | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const list = <T>(items: unknown, read: (item: Record<string, unknown>) => T | null): T[] =>
    Array.isArray(items)
      ? items
          .flatMap((item) => (item && typeof item === 'object' ? [read(item as Record<string, unknown>)] : []))
          .filter((item): item is T => item !== null)
      : []
  const count = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : 0)
  return {
    schedules: list(raw.schedules, (item) =>
      typeof item.id === 'string' && typeof item.title === 'string' && typeof item.nextRunAt === 'number'
        ? { id: item.id, title: item.title, nextRunAt: item.nextRunAt }
        : null,
    ),
    watches: list(raw.watches, (item) =>
      typeof item.url === 'string' && typeof item.title === 'string' ? { url: item.url, title: item.title } : null,
    ),
    messages: count(raw.messages),
    resumes: count(raw.resumes),
    compactions: count(raw.compactions),
    terminals: count(raw.terminals),
  }
}

/** What a quit stops of the work done on its own, by name: this machine's, and each WSL server's it runs. */
export type QuitStops = { schedules: string[]; watches: string[] }

export function quitStopsOf(
  local: BackgroundWork | null,
  wsl: ReadonlyArray<{ distro: string; work: BackgroundWork }>,
): QuitStops {
  const where = (distro: string) => ` (WSL: ${distro})`
  return {
    schedules: [
      ...(local?.schedules ?? []).map((schedule) => schedule.title),
      ...wsl.flatMap(({ distro, work }) => work.schedules.map((schedule) => `${schedule.title}${where(distro)}`)),
    ],
    watches: [
      ...(local?.watches ?? []).map((watch) => watch.title),
      ...wsl.flatMap(({ distro, work }) => work.watches.map((watch) => `${watch.title}${where(distro)}`)),
    ],
  }
}
