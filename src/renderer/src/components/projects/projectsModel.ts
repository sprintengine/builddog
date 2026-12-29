import { useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'

import type { StudioProject } from '../../../../../packages/studio-protocol/src/public'
import { formatEnvironmentRoute } from '../../../../../packages/studio-protocol/src/environment'
import { copy } from '../../../../shared/copy'
import type { EnvironmentEntry } from '../../../../shared/environments'
import type { MachineRef } from '../../../../shared/machine-identity'
import type { Workspace } from '../../../../shared/workspace'
import { useEnvironments } from '../../hooks/useEnvironments'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { reachedOverTailnet, WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import type { RemoteLastKnown } from '../workspace/otherMachines/remoteListFreshness'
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
}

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

/**
 * What a project says it is doing, in words. Its server works this out from the
 * project's chat and that chat's agents, by the rule that draws a chat's own
 * row, so the two can't disagree. An old reading says nothing of work: the
 * row's machine mark says that the machine is away.
 */
export function projectStateWords(project: Pick<WindowProject, 'work' | 'lastKnown'>): string {
  const words = copy.projects.state
  switch (project.work.state) {
    case 'question':
      return words.question
    case 'approval':
      return words.approval
    case 'working':
      return project.lastKnown ? words.wasWorking : words.working(project.work.working)
    case 'failed':
      return words.failed
    case 'done':
      return words.done
    case 'new':
      return words.nothingYet
  }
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
 * Which of this window's records are projects' chats, so that a list of chats
 * leaves them out. What the server says of its projects decides. A record made
 * a moment ago names its project before the list does, and is taken at its
 * word while that project has no chat yet. A chat that outlived its project is
 * an ordinary chat again.
 */
export function projectChatIds(
  workspaces: readonly Pick<Workspace, 'id' | 'projectId'>[],
  projects: readonly Pick<WindowProject, 'id' | 'route' | 'chatId'>[],
): ReadonlySet<string> {
  const here = projects.filter((project) => project.route === WINDOW_STUDIO_ROUTE)
  const ids = new Set(here.flatMap((project) => project.chatId ?? []))
  const waiting = new Set(here.filter((project) => !project.chatId).map((project) => project.id))
  for (const workspace of workspaces) if (workspace.projectId && waiting.has(workspace.projectId)) ids.add(workspace.id)
  return ids
}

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
