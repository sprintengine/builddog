import { createContext, useContext, useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'

import type { StudioProject } from '../../../../../packages/studio-protocol/src/public'
import { formatEnvironmentRoute } from '../../../../../packages/studio-protocol/src/environment'
import { copy } from '../../../../shared/copy'
import type { EnvironmentEntry } from '../../../../shared/environments'
import { projectOfThreadElsewhere } from '../../../../shared/conversation/projectThreads'
import { environmentIdsOf } from '../../../../shared/environment-keys'
import type { MachineRef } from '../../../../shared/machine-identity'
import { projectWorkWords } from '../../../../shared/project-state'
import type { Workspace } from '../../../../shared/workspace'
import { useEnvironments } from '../../hooks/useEnvironments'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { reachedOverTailnet, WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { machineOpens, type RemoteLastKnown } from '../workspace/otherMachines/remoteListFreshness'
import {
  lastKnownOfSource,
  type EnvironmentChatSourceView,
  type RemoteSessionOpenSpec,
} from '../workspace/otherMachines/remoteSessionsModel'
import { useRemoteSessions } from '../workspace/otherMachines/useRemoteSessions'

// The projects of every machine this window reaches, as one list. Each
// machine's server keeps its own and says them with its chats
// (`environmentChats.ts`); this file only joins them. This computer's are read
// the same way, by the `local` route, so nothing here asks which machine a
// project is on.

/** A project, and the machine that keeps it. */
export type WindowProject = StudioProject & {
  /** One of a kind across machines: two servers may give two projects one id. */
  key: string
  route: string
  environmentId: string | null
  machineName: string
  machine: MachineRef
  /** Why this is an old reading, when its machine can't be asked now. */
  lastKnown: RemoteLastKnown | null
  /** The connection to its machine has been down for longer than a short drop (`EnvironmentRows.away`). */
  away?: true
}

/** Whether an agent of a project's chat is the project's own. The person may have added others beside it. */
export const isProjectsAgent = (project: Pick<WindowProject, 'agentId'> | null, agentId: string): boolean =>
  project !== null && (project.agentId ?? agentId) === agentId

/** Every machine's projects, in the order a person keeps them: newest first until one is moved. */
export function windowProjects(input: {
  sources: readonly EnvironmentChatSourceView[]
  environments: readonly EnvironmentEntry[]
  /** False while this device is off the tailnet: what it reaches that way goes with its chats. */
  onTailnet: boolean
}): WindowProject[] {
  const seen = new Set<string>()
  const projects: WindowProject[] = []
  for (const source of input.sources) {
    if (!source.entry.projects || (!input.onTailnet && reachedOverTailnet(source.route))) continue
    // One machine by two ways in keeps one list.
    const place = source.environmentId ?? source.route
    if (seen.has(place)) continue
    seen.add(place)
    const environment =
      input.environments.find((entry) =>
        entry.routes.some((route) => formatEnvironmentRoute(route) === source.route),
      ) ?? null
    const lastKnown = lastKnownOfSource(source, environment)
    for (const project of source.entry.projects)
      projects.push({
        ...project,
        key: `${place}:${project.id}`,
        route: source.route,
        environmentId: source.environmentId,
        machineName: environment?.displayName ?? source.machineName,
        machine: environment?.machine ?? { kind: 'paired', name: source.machineName },
        lastKnown,
        ...(source.entry.away ? { away: true as const } : {}),
      })
  }
  return projects.sort((a, b) => a.sortOrder - b.sortOrder || b.createdAt - a.createdAt || a.key.localeCompare(b.key))
}

/** The projects now, each kept as the same object while nothing about it moved, so that its row does not draw again. */
export function useWindowProjects(): readonly WindowProject[] {
  const { sources, link } = useRemoteSessions()
  const environments = useEnvironments()
  const held = useRef<readonly WindowProject[]>([])
  return useMemo(() => {
    const before = new Map(held.current.map((project) => [project.key, project]))
    const next = windowProjects({ sources, environments, onTailnet: link !== 'down' }).map((project) => {
      const prior = before.get(project.key)
      return prior && JSON.stringify(prior) === JSON.stringify(project) ? prior : project
    })
    const same = next.length === held.current.length && next.every((project, index) => project === held.current[index])
    if (!same) held.current = next
    return held.current
  }, [sources, environments, link])
}

/** Where a change to a project is asked, named as it stands inside a sentence. */
export function targetOfProject(project: Pick<WindowProject, 'route' | 'machineName'>): EnvironmentTarget {
  const { route, machineName } = project
  return { route, name: route === WINDOW_STUDIO_ROUTE ? copy.projects.thisComputer : machineName }
}

/** What a project's row says. When its machine is away, the row's machine mark says so. */
export function projectStateWords(project: Pick<WindowProject, 'work' | 'lastKnown'>): string {
  return projectWorkWords(project.work, project.lastKnown !== null)
}

/** Whether a project waits on the person: the state its row, and its chat's, says loudest. */
export function projectWantsYou(project: Pick<WindowProject, 'work' | 'lastKnown'>): boolean {
  return !project.lastKnown && (project.work.state === 'question' || project.work.state === 'approval')
}

/** What opening a project's chat asks: the chat's address, as its row would give it. Null before the first message. */
export function openSpecOfProject(project: WindowProject): RemoteSessionOpenSpec | null {
  if (!project.chatId) return null
  return {
    route: project.route,
    machineName: project.machineName,
    chatId: project.chatId,
    agent: project.agentId ? { agentId: project.agentId, sessionId: '', title: project.name, cli: null } : null,
    title: project.name,
    workspaceName: project.name,
    workspaceRoot: project.repositories[0] ?? null,
    repository: null,
    environmentId: project.environmentId,
  }
}

/**
 * The projects whose threads elsewhere are found by way of them: those whose
 * machine can be opened now. While one is away its threads run on, on machines
 * that this window may reach, and there is no other way to read and answer them.
 */
const leadingTo = <P extends Partial<Pick<WindowProject, 'lastKnown' | 'away'>>>(
  projects: readonly P[],
): readonly P[] => projects.filter((project) => !project.away && machineOpens(project.lastKnown ?? null))

/** The project that leads to a chat of another machine (`leadingTo`), as this window last read them; null for any other. */
export const projectLeadingTo = (chat: { environmentId: string | null; chatId: string }) =>
  projectOfThreadElsewhere(leadingTo(knownProjects()), chat)

/** A chat as a row, a link or a notice names it, and a sub-agent in it where a link does. */
export type NamedChat = {
  environmentId: string | null
  chatId: string
  agentId?: string | null
  under?: readonly string[]
}

/**
 * How a chat that is a project's thread on another machine opens: the
 * project's chat, and the thread beside it (`openLinkedSubagent`), as a thread
 * on the project's own machine does. Null for any other chat, and for one whose
 * machine has not said its id. Null too while the project's machine is away:
 * the thread is then an ordinary chat (`leadingTo`), and opens as one.
 */
export function projectThreadToOpen(
  projects: readonly WindowProject[],
  chat: NamedChat,
): { spec: RemoteSessionOpenSpec; under: string[]; agentId: string } | null {
  const found = chat.environmentId === null ? null : projectOfThreadElsewhere(leadingTo(projects), chat)
  const spec = found ? openSpecOfProject(found.project) : null
  if (!found || !spec) return null
  const under = [found.project.agentId]
  // A link can name a sub-agent of the thread, which opens in it.
  return chat.agentId && chat.under?.[0] === found.agentId
    ? { spec, under: [...under, ...chat.under], agentId: chat.agentId }
    : { spec, under, agentId: found.agentId }
}

/**
 * Which of this window's records are projects' chats, so that a list of chats
 * leaves them out. What the server says of its projects decides. A record made
 * a moment ago names its project before the list does, and is taken at its
 * word while that project has no chat yet. A chat that outlived its project is
 * an ordinary chat again. A thread that another machine's project runs on this
 * computer is one of them too (`threadsRunHere`).
 */
export function projectChatIds(
  workspaces: readonly ChatRecord[],
  projects: readonly Pick<WindowProject, 'id' | 'route' | 'chatId' | 'threadsElsewhere' | 'lastKnown' | 'away'>[],
  ownEnvironmentId: string | null,
): ReadonlySet<string> {
  const here = projects.filter((project) => project.route === WINDOW_STUDIO_ROUTE)
  const ids = new Set(here.flatMap((project) => project.chatId ?? []))
  const waiting = new Set(here.filter((project) => !project.chatId).map((project) => project.id))
  for (const workspace of workspaces) if (workspace.projectId && waiting.has(workspace.projectId)) ids.add(workspace.id)
  for (const id of threadsRunHere(workspaces, projects, ownEnvironmentId)) ids.add(id)
  return ids
}

type ChatRecord = Pick<Workspace, 'id' | 'projectId'> & { agents?: Readonly<Record<string, unknown>> }

/**
 * Which of this window's records are threads that another machine's project
 * runs on this computer. A project knows a thread's agent before this computer
 * has made the thread's chat, and hears the chat's id a moment after, so a
 * record is known by its agent too: it would show in the list for that moment.
 */
export function threadsRunHere(
  workspaces: readonly ChatRecord[],
  projects: readonly Pick<WindowProject, 'threadsElsewhere' | 'lastKnown' | 'away'>[],
  ownEnvironmentId: string | null,
): ReadonlySet<string> {
  const here = leadingTo(projects).flatMap(
    (project) => project.threadsElsewhere?.filter((thread) => thread.environmentId === ownEnvironmentId) ?? [],
  )
  if (here.length === 0) return NO_CHATS
  const agents = new Set(here.map((thread) => thread.agentId))
  const chats = new Set(here.map((thread) => thread.chatId))
  return new Set(
    workspaces
      .filter(({ id, agents: its }) => chats.has(id) || Object.keys(its ?? {}).some((agentId) => agents.has(agentId)))
      .map(({ id }) => id),
  )
}

const NO_CHATS: ReadonlySet<string> = new Set()

/** This computer's environment id, once the window's list of machines says it. */
export function useOwnEnvironmentId(): string | null {
  return environmentIdsOf(useEnvironments())?.local ?? null
}

/** The projects as this window last read them, outside React: for a link that names one of their threads. */
const knownProjects = (): readonly WindowProject[] => useKnown.getState().projects

const useKnown = create<{ projects: readonly WindowProject[] }>()(() => ({ projects: [] }))

/** Keep the list for a chat's own pane (`useChatProject`). Called once in a window, by the sidebar's owner. */
export function usePublishWindowProjects(projects: readonly WindowProject[]): void {
  useEffect(() => useKnown.setState({ projects }), [projects])
  useEffect(() => () => useKnown.setState({ projects: [] }), [])
}

/** The project whose chat this is, wherever it runs. Null for an ordinary chat. */
export function useChatProject(chat: {
  environment: Pick<EnvironmentTarget, 'route'> | null
  chatId: string
}): WindowProject | null {
  const route = chat.environment?.route ?? WINDOW_STUDIO_ROUTE
  return useKnown(({ projects }) => {
    const held = projects.filter((project) => project.chatId === chat.chatId)
    // One machine can be reached two ways, and is listed by one of them.
    return held.find((project) => project.route === route) ?? held[0] ?? null
  })
}

/** The project that what is drawn here belongs to: its chat's, and that of every subagent opened from it. */
const ProjectAroundContext = createContext<WindowProject | null>(null)
export const ProjectAroundProvider = ProjectAroundContext.Provider

export function useProjectAround(): WindowProject | null {
  return useContext(ProjectAroundContext)
}

/** How long this computer's record of a chat that was just made is waited for. */
const RECORD_WAIT_MS = 10_000

/** This window's record of a chat, which follows its server's answer. False when it does not come. */
export function workspaceRecordArrives(chatId: string, waitMs = RECORD_WAIT_MS): Promise<boolean> {
  const here = (): boolean => useWorkspaceStore.getState().workspaces.some((workspace) => workspace.id === chatId)
  if (here()) return Promise.resolve(true)
  return new Promise((resolve) => {
    const settle = (arrived: boolean): void => {
      clearTimeout(timer)
      stop()
      resolve(arrived)
    }
    const stop = useWorkspaceStore.subscribe(() => here() && settle(true))
    const timer = setTimeout(() => settle(false), waitMs)
  })
}
