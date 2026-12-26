import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import {
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  STUDIO_RESIDENTS_CAPABILITY,
  type ComputerDestination,
  type ComputerFrame,
  type ComputerView,
  type HomeMachineState,
  type Resident,
  type ResidentComputerCheck,
  type ResidentLook,
  type ResidentRoutine,
  type ResidentSchedule,
  type ResidentsSnapshot,
  type StudioMethod,
  type StudioMethodParams,
  type StudioMethodResult,
} from '../../../../packages/studio-protocol/src/public'
import { formatEnvironmentRoute, parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { EnvironmentEntry } from '../../../shared/environments'
import type { ResidentsSettings } from '../../../shared/residents'
import { currentEnvironments, useEnvironments, watchEnvironments } from '../hooks/useEnvironments'
import {
  keepUnlistedRoute,
  environmentCommandId,
  environmentRouteAvailable,
  environmentStudioAvailable,
  followEnvironmentStudio,
  withEnvironmentStudio,
  WINDOW_STUDIO_ROUTE,
  type EnvironmentTarget,
} from './environmentStudio'
import { followHomeMachine, OWN_DESKTOP, pairedDesktopTarget } from './homeMachine'
import { windowStudioIsAnotherMachine } from './windowStudioClient'

// The person's long-lived agents, as a window reaches them
// (docs/design/long-lived-agents.md). People call them "Dog bots".
//
// Who they are is asked of each desktop: this window's own BuildDog, and every
// paired desktop that offers `residents` and that this person owns. Their chats
// and their browser are on the server in their container, which is reached as a
// chat in any container is: by the environment that the agent's `chat` names.
//
// A new one is made on the home machine (docs/decisions/0004), or on this
// window's own desktop while the person has not chosen one (`useResidentHome`).

/** One desktop's agents. `name` is null for this window's own. */
export type ResidentDesktop = { target: EnvironmentTarget; name: string | null; snapshot: ResidentsSnapshot }

/** The first agent on a desktop builds the image of their computer, which takes minutes. */
const OPEN_TIMEOUT_MS = 50 * 60_000

type Followed = { target: EnvironmentTarget; name: string | null; snapshot: ResidentsSnapshot | null; stop: () => void }

const followed = new Map<string, Followed>()
const listeners = new Set<() => void>()
let desktops: readonly ResidentDesktop[] = []
let unwatchList: (() => void) | null = null
// The home machine as this window's own desktop knows it: null while none is chosen, undefined before it answered.
let chosen: HomeMachineState['home'] | undefined
let unfollowHome: (() => void) | null = null
let ownName: string | null = null
// The agents' computers that this window has heard of. A desktop whose agents
// are turned off names none, and their chats are still theirs.
const computers = new Set<string>()

function publish(): void {
  desktops = [...followed.values()].flatMap(({ target, name, snapshot }) =>
    snapshot ? [{ target, name, snapshot }] : [],
  )
  for (const { snapshot } of desktops)
    for (const { chat } of snapshot.residents) if (chat) computers.add(chat.environmentId)
  for (const listener of [...listeners]) listener()
}

function followDesktop(target: EnvironmentTarget, name: string | null): Followed {
  const entry: Followed = { target, name, snapshot: null, stop: () => undefined }
  const take = (snapshot: ResidentsSnapshot): void => {
    entry.snapshot = snapshot
    if (followed.get(target.route) === entry) publish()
  }
  entry.stop = followEnvironmentStudio(target, (client) => {
    // Another person's desktop refuses its agents, so it is not asked.
    if (!client.supports(STUDIO_RESIDENTS_CAPABILITY) || client.grant.owner === false) return () => undefined
    let pushed = false
    const stop = client.subscribe(
      'residents.changed',
      {},
      {
        onPayload: (snapshot) => {
          pushed = true
          take(snapshot)
        },
      },
    )
    client.request('residents.list', {}).then(
      (snapshot) => {
        // What was pushed meanwhile is newer.
        if (!pushed) take(snapshot)
      },
      () => undefined,
    )
    return stop
  })
  return entry
}

/** The desktops to ask: this window's own, and the paired ones that this person owns. */
function desktopsToFollow(
  environments: readonly EnvironmentEntry[],
): { target: EnvironmentTarget; name: string | null }[] {
  const own = environmentRouteAvailable(WINDOW_STUDIO_ROUTE) ? [{ target: OWN_DESKTOP, name: null }] : []
  if (!environmentStudioAvailable()) return own
  const paired = environments.flatMap((entry) => {
    const target = pairedDesktopTarget(entry)
    return target ? [{ target, name: entry.displayName }] : []
  })
  return [...own, ...paired]
}

function syncDesktops(): void {
  const wanted = new Map(desktopsToFollow(currentEnvironments()).map((each) => [each.target.route, each]))
  let changed = false
  for (const [route, entry] of [...followed]) {
    const still = wanted.get(route)
    if (still && still.name === entry.name) continue
    entry.stop()
    followed.delete(route)
    changed = true
  }
  for (const [route, { target, name }] of wanted) {
    if (followed.has(route)) continue
    followed.set(route, followDesktop(target, name))
  }
  if (changed) publish()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    unwatchList = watchEnvironments(syncDesktops)
    unfollowHome = followHomeMachine(OWN_DESKTOP, (answer) => {
      chosen = answer.needsUpdate ? null : answer.state.home
      ownName = answer.needsUpdate ? null : (answer.state.candidates.find((each) => each.here)?.name ?? null)
      for (const each of [...listeners]) each()
    })
    syncDesktops()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    unwatchList?.()
    unwatchList = null
    unfollowHome?.()
    unfollowHome = null
    chosen = undefined
    for (const entry of followed.values()) entry.stop()
    followed.clear()
    desktops = []
  }
}

/** Every desktop that answered with its agents, this window's own first. */
export function useResidentDesktops(): readonly ResidentDesktop[] {
  return useSyncExternalStore(subscribe, () => desktops)
}

/** Hear of the agents each time that a desktop says how they are, and at once with what is known. */
export function watchResidentDesktops(listener: (desktops: readonly ResidentDesktop[]) => void): () => void {
  const hear = (): void => listener(desktops)
  const stop = subscribe(hear)
  hear()
  return stop
}

/** The agent that this window shows whose chat is at this address, as a notice or a link names it; null for any other. */
export function residentOfChat(address: {
  environmentId: string | null
  chatId: string
}): { route: string; id: string } | null {
  for (const { target, snapshot } of shownResidentDesktops(desktops))
    for (const { id, chat } of snapshot.residents)
      if (chat && chat.environmentId === address.environmentId && chat.workspaceId === address.chatId)
        return { route: target.route, id }
  return null
}

/** The desktops whose agents this window shows: none where this desktop's own policy does not allow agents. */
export function shownResidentDesktops(all: readonly ResidentDesktop[]): readonly ResidentDesktop[] {
  if (all.some((desktop) => desktop.name === null && desktop.snapshot.availability === 'policy')) return []
  return all.filter((desktop) => desktop.snapshot.availability === 'on')
}

/**
 * The desktop where a new one is made, and whether one can be made there now.
 * `name` is null for this window's own desktop. `asking` is before anything is
 * known, and `old` is a BuildDog from before the feature.
 */
export type ResidentHome = {
  name: string | null
  state: 'ready' | 'off' | 'policy' | 'away' | 'old' | 'asking'
  /** Null while there is no way to it. */
  target: EnvironmentTarget | null
  /** For `away`: this computer's managed policy forbids connecting to it, in its words. */
  why?: string
}

const HOME_STATES = { on: 'ready', off: 'off', policy: 'policy' } as const

/** Which desktop new ones are made on: the home machine, else this window's own. */
export function residentHomeOf(
  home: HomeMachineState['home'] | undefined,
  all: readonly ResidentDesktop[],
  environments: readonly EnvironmentEntry[],
): ResidentHome {
  const own = all.find((desktop) => desktop.name === null)
  // A policy against them on this desktop hides every one, so none is made from here either.
  if (own?.snapshot.availability === 'policy') return { name: null, target: own.target, state: 'policy' }
  if (home === undefined) return { name: null, target: null, state: 'asking' }
  if (home === null || home.here)
    return {
      name: null,
      target: OWN_DESKTOP,
      state: own ? HOME_STATES[own.snapshot.availability] : 'asking',
    }
  const entry = environments.find((each) => each.environmentId === home.environmentId)
  const name = entry?.displayName ?? home.name
  const target = entry ? pairedDesktopTarget(entry) : null
  if (!entry || !target) return { name, target: null, state: 'away' }
  const there = all.find((desktop) => desktop.target.route === target.route)
  if (entry.connection.notAllowed && entry.connection.detail)
    return { name, target, state: 'away', why: entry.connection.detail }
  if (entry.connection.state === 'connecting' && !there) return { name, target, state: 'asking' }
  if (entry.connection.state !== 'up' && entry.connection.state !== 'connecting') return { name, target, state: 'away' }
  if (there) return { name, target, state: HOME_STATES[there.snapshot.availability] }
  const old = entry.descriptor && !entry.descriptor.capabilities.includes(STUDIO_RESIDENTS_CAPABILITY)
  return { name, target, state: old ? 'old' : 'asking' }
}

/** What the window's own desktop is called: null for the computer that the person sits at, its name in a browser tab. */
export function ownDesktopName(): string | null {
  return windowStudioIsAnotherMachine() ? ownName : null
}

/** Where a new one is made, followed as it changes. */
export function useResidentHome(): ResidentHome {
  const all = useResidentDesktops()
  const home = useSyncExternalStore(subscribe, () => chosen)
  const environments = useEnvironments()
  return useMemo(() => residentHomeOf(home, all, environments), [home, all, environments])
}

/** Follow the switch and the model of one desktop's agents. */
export function followResidentsSettings(
  desktop: EnvironmentTarget,
  deliver: (settings: ResidentsSettings | null) => void,
): () => void {
  return followEnvironmentStudio(desktop, (client) => {
    if (!client.supports(STUDIO_AGENT_SETTINGS_CAPABILITY)) return () => undefined
    let pushed = false
    const stop = client.subscribe(
      'launchSettings.changed',
      {},
      {
        onPayload: (record) => {
          pushed = true
          deliver(record.settings.residents ?? null)
        },
      },
    )
    client.request('launchSettings.get', {}).then(
      ({ settings }) => {
        if (!pushed) deliver(settings.residents ?? null)
      },
      () => undefined,
    )
    return stop
  })
}

/**
 * Whether an environment is the computer that some desktop's agents share. Its
 * chats are theirs, so they are listed with the agents and nowhere else.
 */
export function isResidentsEnvironment(environmentId: string | null): boolean {
  return environmentId !== null && computers.has(environmentId)
}

type Unsent<M extends StudioMethod> = Omit<StudioMethodParams<M>, 'commandId'>

/** One change asked of a desktop, under a command id of its own. Rejects in that desktop's words. */
function change<M extends StudioMethod>(
  desktop: EnvironmentTarget,
  method: M,
  params: Unsent<M>,
  timeoutMs?: number,
): Promise<StudioMethodResult<M>> {
  const commandId = environmentCommandId()
  return withEnvironmentStudio(
    desktop,
    (client) => client.request(method, { ...params, commandId } as StudioMethodParams<M>),
    timeoutMs === undefined ? {} : { timeoutMs },
  )
}

type ResidentDraft = { name: string; look: ResidentLook; painting: string }
export type RoutineDraft = {
  id?: string
  residentId: string
  title: string
  prompt: string
  schedule: ResidentSchedule
}

export const residentsApi = {
  create: async (desktop: EnvironmentTarget, draft: ResidentDraft & { job?: string }): Promise<Resident> =>
    (await change(desktop, 'residents.create', draft)).resident,
  update: async (desktop: EnvironmentTarget, id: string, draft: ResidentDraft): Promise<Resident> =>
    (await change(desktop, 'residents.update', { id, ...draft })).resident,
  remove: (desktop: EnvironmentTarget, id: string) => change(desktop, 'residents.delete', { id }),
  /** Wakes the computer, and makes it the first time, so it can take minutes. */
  open: async (desktop: EnvironmentTarget, id: string): Promise<Resident> =>
    (await change(desktop, 'residents.open', { id }, OPEN_TIMEOUT_MS)).resident,
  seen: (desktop: EnvironmentTarget, id: string) => change(desktop, 'residents.seen', { id }),
  saveRoutine: async (desktop: EnvironmentTarget, draft: RoutineDraft): Promise<ResidentRoutine> =>
    (await change(desktop, 'residents.routine.save', draft)).routine,
  pauseRoutine: (desktop: EnvironmentTarget, id: string, paused: boolean) =>
    change(desktop, 'residents.routine.pause', { id, paused }),
  // It starts the computer when that sleeps.
  runRoutine: (desktop: EnvironmentTarget, id: string) =>
    change(desktop, 'residents.routine.run', { id }, OPEN_TIMEOUT_MS),
  removeRoutine: (desktop: EnvironmentTarget, id: string) => change(desktop, 'residents.routine.delete', { id }),
  saveKey: (desktop: EnvironmentTarget, id: string, name: string, value: string) =>
    change(desktop, 'residents.key.save', { id, name, value }),
  forgetKey: (desktop: EnvironmentTarget, id: string, name: string) =>
    change(desktop, 'residents.key.forget', { id, name }),
  allowChat: (desktop: EnvironmentTarget, id: string, chat: string) =>
    change(desktop, 'residents.chat.allow', { id, chat }),
  forbidChat: (desktop: EnvironmentTarget, id: string, chat: string) =>
    change(desktop, 'residents.chat.forbid', { id, chat }),
  saveSettings: (desktop: EnvironmentTarget, residents: Partial<ResidentsSettings>) =>
    change(desktop, 'launchSettings.update', { patch: { residents } }),
  /** Whether the computer that they share could run there now. Nothing is made or started for it. */
  checkComputer: async (desktop: EnvironmentTarget): Promise<ResidentComputerCheck['problem']> =>
    (await withEnvironmentStudio(desktop, (client) => client.request('residents.computer.check', {}))).problem,
  deleteComputer: (desktop: EnvironmentTarget) => change(desktop, 'residents.computer.delete', {}, OPEN_TIMEOUT_MS),
}

/**
 * Wake the computer that a route reaches, when it is one that agents share and
 * it sleeps. Answers whether it was woken.
 */
export async function wakeResidentsAt(route: string): Promise<boolean> {
  const parsed = parseEnvironmentRoute(route)
  const environmentId =
    currentEnvironments().find((entry) => entry.routes.some((each) => formatEnvironmentRoute(each) === route))
      ?.environmentId ?? (parsed?.kind === 'relay' ? parsed.environment : null)
  if (!environmentId) return false
  for (const { target, snapshot } of desktops) {
    const there = snapshot.residents.find((each) => each.chat?.environmentId === environmentId)
    if (!there) continue
    if (snapshot.computer.state === 'running') return false
    await residentsApi.open(target, there.id)
    return true
  }
  return false
}

/**
 * The way to the computer of the agent whose chat is open. `through` is the
 * route of the paired desktop that carries this window there, for a computer
 * that the environment list leaves out; null for one that the list holds.
 */
export type OpenResident = EnvironmentTarget & { through: string | null }

// The chat that is open, for what follows a paired desktop's containers one at
// a time (`useFollowWindowEnvironments`).
let openChat: OpenResident | null = null
const openChatListeners = new Set<() => void>()

function setOpenResident(next: OpenResident | null): void {
  openChat = next
  for (const listener of [...openChatListeners]) listener()
}

/** The way to the agent's chat that this window shows, or null. */
export function openResident(): OpenResident | null {
  return openChat
}

export function useOpenResident(): OpenResident | null {
  return useSyncExternalStore((listener) => {
    openChatListeners.add(listener)
    return () => openChatListeners.delete(listener)
  }, openResident)
}

/**
 * How this window reaches the server that holds an agent's chat, or null while
 * it knows no way there. A paired desktop keeps its agents' computer out of
 * every list of machines, so this window has no entry for it. That desktop
 * still carries the owner's own devices to it, by its environment id.
 */
export function useResidentEnvironment(desktop: ResidentDesktop, chat: Resident['chat']): EnvironmentTarget | null {
  const environments = useEnvironments()
  const environmentId = chat?.environmentId ?? null
  const entry = environmentId ? environments.find((each) => each.environmentId === environmentId) : undefined
  const listed = entry?.routes[0] ? formatEnvironmentRoute(entry.routes[0]) : null
  const carried = listed || !environmentId ? null : relayRoute(desktop.target.route, environmentId)
  const route = listed ?? carried
  const through = carried ? desktop.target.route : null
  const name = entry?.displayName ?? desktop.name ?? ''
  useEffect(() => {
    if (!route) return
    const letGo = through ? keepUnlistedRoute(route, through) : null
    setOpenResident({ route, name, through })
    return () => {
      setOpenResident(null)
      letGo?.()
    }
  }, [route, name, through])
  return useMemo(() => (route ? { route, name } : null), [route, name])
}

/** The route to a server that a paired desktop carries this window to; null for a desktop that is not a paired one. */
function relayRoute(desktop: string, environmentId: string): string | null {
  const via = parseEnvironmentRoute(desktop)
  if (via?.kind !== 'tailnet') return null
  const route = `relay:${via.connection}.${environmentId}`
  return parseEnvironmentRoute(route) ? route : null
}

/** The agent's page as its server last said it, or null before that. `awake` is whether that server runs. */
export function useComputerView(
  target: EnvironmentTarget | null,
  resident: string,
  awake: boolean,
): [view: ComputerView | null, take: (view: ComputerView) => void] {
  const [view, setView] = useState<ComputerView | null>(null)
  useEffect(() => {
    setView(null)
    if (!target || !awake) return
    return followEnvironmentStudio(target, (client) => {
      if (!client.supports(STUDIO_RESIDENT_COMPUTER_CAPABILITY)) return () => undefined
      return client.subscribe('computer.changed', { resident }, { onPayload: setView })
    })
  }, [target, resident, awake])
  return [view, setView]
}

/**
 * Follow the pictures of an agent's page while `target` is given. `onFrame` is
 * handed the picture and what to call once it is drawn: the next one is sent
 * only after that.
 */
export function useComputerFrames(
  target: EnvironmentTarget | null,
  resident: string,
  maxWidth: number,
  onFrame: (frame: ComputerFrame, drawn: () => void) => void,
): void {
  const heard = useRef(onFrame)
  heard.current = onFrame
  useEffect(() => {
    if (!target) return
    return followEnvironmentStudio(target, (client) => {
      if (!client.supports(STUDIO_RESIDENT_COMPUTER_CAPABILITY)) return () => undefined
      return client.subscribe(
        'computer.frames',
        { resident, maxWidth },
        {
          onPayload: (frame) =>
            heard.current(frame, () => {
              client.request('computer.frameSeen', { resident, seq: frame.seq }).catch(() => undefined)
            }),
        },
      )
    })
  }, [target, resident, maxWidth])
}

/** What a person does to an agent's page. Control belongs to the connection, which the frames hold open. */
export const computerApi = {
  take: (target: EnvironmentTarget, resident: string): Promise<ComputerView> =>
    withEnvironmentStudio(target, (client) => client.request('computer.take', { resident })),
  handBack: (target: EnvironmentTarget, resident: string): Promise<ComputerView> =>
    withEnvironmentStudio(target, (client) => client.request('computer.handBack', { resident })),
  navigate: (target: EnvironmentTarget, resident: string, to: ComputerDestination): Promise<ComputerView> =>
    withEnvironmentStudio(target, (client) => client.request('computer.navigate', { resident, to })),
}
