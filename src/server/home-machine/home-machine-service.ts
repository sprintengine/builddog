import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { isEnvironmentId } from '../../../packages/studio-protocol/src/environment'
import { STUDIO_HOME_MACHINE_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import {
  HOME_MACHINE_MAX_ITEMS,
  HOME_MACHINE_MAX_NAMED,
  HOME_MACHINE_SENT_MEDIA_TYPE,
  readHomeMachineChoice,
  readHomeMachineItems,
  readHomeMachineList,
  type HomeMachineCandidate,
  type HomeMachineChoice,
  type HomeMachineContent,
  type HomeMachineGroup,
  type HomeMachineItem,
  type HomeMachineList,
  type HomeMachineNamedItem,
  type HomeMachineReplaced,
  type HomeMachineSendAnswer,
  type HomeMachineSent,
  type HomeMachineState,
  type HomeMachineWaiting,
} from '../../../packages/studio-protocol/src/public'
import { sendUpload } from '../../main/environments/container/container-extensions'
import { copy } from '../../shared/copy'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import { compareItem, NO_BASE, type Base, type Checksum } from './compare'
import { homeMachineRefusal, peerHomeMachineRefusal } from '../policy/home-machine-policy'
import { pairedMachinesRefusal } from '../policy/remote-control-policy'
import { createHomeMachineStore } from './home-store'
import { covers, isKnownItem, itemName, setupFileOf, type ItemSnapshot, type MachineItems } from './items'
import { createReplacedItems, type ReplacedItems } from './replaced-items'
import { errorMessage } from '../../shared/errors'

// The home machine, on one desktop (docs/design/home-machine.md). One of the
// owner's desktops is home, and its copy of the person's settings counts.
//
// On the home machine this answers what it has, takes what is sent when its
// own copy is still the one that the sender knew, and tells the owner's other
// desktops that something changed. It keeps no record of them.
//
// On any other desktop it runs the sync: read the home machine's list, compare
// each item with the two checksums last agreed on (`compare.ts`), send what
// only this desktop changed, and take the rest. A copy of its own that both
// changed is kept in a backup folder first (`replaced-items.ts`). What was
// agreed is written down only after the content is in place, so a sync that
// stops part way is finished by the next one.
//
// Whatever a sync removes is kept in the backup folder of the machine that
// removes it, too. A setup that is gone whole was not deleted file by file: its
// folder was emptied, by a new install for one, and it is filled again.

/** A paired machine, as the mesh holds it. */
export type HomeMachinePeer = {
  id: string
  machineName: string
  scopes: readonly string[]
  /** Absent until that machine has said which one it is. */
  environmentId?: string
  lastConnectedAt?: string | null
}

export type HomeMachinePeers = {
  list(): HomeMachinePeer[]
  /** Ask one machine's BuildDog; rejects with the reason it could not. */
  ask<T>(connectionId: string, work: (client: StudioClient) => Promise<T>, timeoutMs?: number): Promise<T>
  /** Hear each machine that the mesh has just found reachable. Returns the unsubscriber. */
  onReached(listener: (connectionId: string) => void): () => void
}

export type HomeMachineServiceOptions = {
  /** BuildDog's data folder: where the choice and the bases are kept. */
  dataDir: () => string
  /** This desktop: the id that its data folder is known by, which never changes, and its name. */
  self: { environmentId: () => string; name: () => Promise<string> }
  /** This machine's home folder, which the paths that it sends name. */
  home: () => string
  items: MachineItems
  peers: () => HomeMachinePeers
  /** Hear each change to a setting here, a synced one or not. Returns the unsubscriber. */
  onSettingsChanged?: (listener: () => void) => () => void
  /** Told when a sync wrote or removed a file of an agent's setup here. */
  onSetupsWritten?: () => void
  now?: () => number
  /** How long after a setting changes this desktop looks at it, so that several changes make one sync. */
  settleMs?: number
  log?: (message: string) => void
}

export type HomeMachineService = {
  state(): Promise<HomeMachineState>
  /** Null when the machine is not one of the candidates. */
  choose(environmentId: string): Promise<HomeMachineState | null>
  /** Null when this desktop is the home machine, which always takes part. */
  setTakesPart(takesPart: boolean): Promise<HomeMachineState | null>
  /** Hear another desktop's choice, and answer the later of the two. */
  trade(choice: HomeMachineChoice | null): Promise<HomeMachineChoice | null>
  /** The home machine said that something changed on it. */
  poked(): void
  /** What this machine has. This and the next two are null when it is not the home machine. */
  list(): Promise<HomeMachineList | null>
  /** The items named that this machine syncs, as they are now. */
  read(ids: readonly string[]): Promise<{ home: string; items: HomeMachineItem[] } | null>
  receive(sent: HomeMachineSent): Promise<HomeMachineSendAnswer[] | null>
  /**
   * Something here may have changed, such as a setup file before an agent is
   * launched. The home machine tells the others, and any other desktop syncs.
   */
  look(): Promise<void>
  onChanged(listener: (state: HomeMachineState) => void): () => void
  onReplaced(listener: (replaced: HomeMachineReplaced) => void): () => void
  start(): void
  stop(): void
}

const DAY_MS = 24 * 60 * 60_000
const SETTLE_MS = 1_000
/** How long a step that carries content may take: a whole setup over a slow link. */
const CONTENT_TIMEOUT_MS = 5 * 60_000
/** The most content that one read asks for or one send carries. */
const MAX_BATCH_BYTES = 8 * 1024 * 1024
/** How many times in a row a sync starts over because something changed under it. */
const MAX_ROUNDS = 5

/** The home machine could not be asked, or gave no answer that reads. */
class HomeAway extends Error {}
/** The home machine's own managed policy does not let it share settings. The message says so in words for the person. */
class HomeNotAllowed extends Error {}
/** The home machine answers, but its BuildDog does not know what a home machine is. */
class HomeOutdated extends Error {}
/** The choice changed, or this desktop stopped taking part, while a sync ran. */
class SyncStopped extends Error {}

/** The later of two choices. Two made in the same millisecond are told apart by their ids, the same way on every desktop. */
export function laterChoice(a: HomeMachineChoice | null, b: HomeMachineChoice | null): HomeMachineChoice | null {
  if (!a || !b) return a ?? b
  if (a.chosenAt !== b.chosenAt) return a.chosenAt > b.chosenAt ? a : b
  return a.environmentId >= b.environmentId ? a : b
}

/** Ids in groups that each fit one request. */
function batches(ids: readonly string[], bytesOf: (id: string) => number): string[][] {
  const out: string[][] = []
  let bytes = 0
  for (const id of ids) {
    const size = bytesOf(id)
    const last = out[out.length - 1]
    if (!last || last.length >= HOME_MACHINE_MAX_ITEMS || bytes + size > MAX_BATCH_BYTES) {
      out.push([id])
      bytes = size
    } else {
      last.push(id)
      bytes += size
    }
  }
  return out
}

/** What a snapshot holds, as one string to compare with the last one. */
function fingerprint(snapshot: ItemSnapshot, only: (id: string) => boolean = () => true): string {
  const items = [...snapshot.items].filter(([id]) => only(id)).map(([id, item]) => `${id} ${item.checksum}`)
  return items.sort().join('\n')
}
const isSetting = (id: string): boolean => !id.startsWith('setup/')

/** What is waiting for one reason, with the first items named. */
function waitingFor(
  reason: HomeMachineWaiting['reason'],
  items: readonly HomeMachineNamedItem[],
  more: Pick<HomeMachineWaiting, 'onHome' | 'message'> = {},
): HomeMachineWaiting {
  return { reason, count: items.length, items: items.slice(0, HOME_MACHINE_MAX_NAMED), ...more }
}

/** The setups that are past the limits on one machine. */
function tooLargeIn(groups: readonly HomeMachineGroup[], onHome: boolean): HomeMachineWaiting[] {
  const setups = groups
    .filter((group) => group.tooLarge)
    .map(({ prefix }) => {
      const runtime = setupFileOf(prefix)?.entry.runtime ?? prefix
      const name = copy.settings.agentSyncSection.runtimeNames[runtime] ?? runtime
      return { id: prefix, name: copy.server.homeMachine.setupName(name) }
    })
  return setups.length > 0 ? [waitingFor('too_large', setups, onHome ? { onHome: true } : {})] : []
}

export function createHomeMachineService(options: HomeMachineServiceOptions): HomeMachineService {
  const now = options.now ?? Date.now
  const { items } = options
  const store = createHomeMachineStore(options.dataDir, options.log)
  const changed = new Set<(state: HomeMachineState) => void>()
  const replaced = new Set<(replaced: HomeMachineReplaced) => void>()
  /** What syncs wrote over while nobody was listening. */
  let untold: { homeName: string; folders: Set<string>; items: Map<string, HomeMachineNamedItem> } | null = null
  const stops: Array<() => void> = []
  let stopped = false
  /** How the last sync ended; null before the first one. On the home machine, only what is too large there. */
  let waiting: HomeMachineWaiting[] | null = null
  /** What the last look at this machine's settings, and at everything, found. */
  let lastSettings: string | null = null
  let lastAll: string | null = null
  let announced = ''

  let ownId: string | null = null
  const selfId = (): string => (ownId ??= options.self.environmentId())
  const isHome = async (): Promise<boolean> => {
    await store.load()
    return store.read().choice?.environmentId === selfId()
  }

  /** The desktops of the owner's own that this one is paired with. */
  const ownersPeers = (): HomeMachinePeer[] =>
    options
      .peers()
      .list()
      .filter((peer) => tailnetDeviceIsOwners(peer.scopes))

  /** The pairing to a machine; the one that was reached last when there are several. */
  const peerOf = (environmentId: string): HomeMachinePeer | null =>
    ownersPeers()
      .filter((peer) => peer.environmentId === environmentId)
      .sort((a, b) => (b.lastConnectedAt ?? '').localeCompare(a.lastConnectedAt ?? ''))[0] ?? null

  // ── What Settings shows ─────────────────────────────────────────────────

  const candidates = async (): Promise<HomeMachineCandidate[]> => {
    const found = new Map<string, HomeMachineCandidate>()
    const environmentId = selfId()
    if (isEnvironmentId(environmentId))
      found.set(environmentId, { environmentId, name: await options.self.name(), here: true })
    for (const peer of ownersPeers())
      if (isEnvironmentId(peer.environmentId) && !found.has(peer.environmentId))
        found.set(peer.environmentId, { environmentId: peer.environmentId, name: peer.machineName })
    return [...found.values()]
  }

  const state = async (): Promise<HomeMachineState> => {
    await store.load()
    const found = await candidates()
    const { choice, takesPart, lastSyncedAt } = store.read()
    const here = choice?.environmentId === selfId()
    const active = choice !== null && (here || takesPart)
    const waits = active ? (waiting ?? []) : []
    const refusal = homeMachineRefusal()
    // `start` and `look` do nothing under the policy, so nothing is up to date and nothing waits.
    return {
      home: choice ? { ...choice, here } : null,
      takesPart: here || takesPart,
      upToDate: active && (here || waiting !== null) && waits.length === 0,
      waiting: waits,
      lastSyncedAt: here ? null : lastSyncedAt,
      candidates: found,
      ...(refusal ? { upToDate: false, waiting: [], notAllowed: refusal } : {}),
    }
  }

  /** Tell whoever follows the state, when it is not what they last heard. */
  const announce = async (): Promise<HomeMachineState> => {
    const next = await state()
    const said = JSON.stringify(next)
    if (said !== announced) {
      announced = said
      for (const listener of changed) listener(next)
    }
    return next
  }

  /**
   * Say what a sync wrote over. While no window follows it, as when BuildDog
   * starts, it is held for the first one that does, joined with what is held.
   */
  const tellReplaced = (homeName: string, wroteOver: readonly HomeMachineNamedItem[], folder: string): void => {
    // not-copy: only the log has this. The window has words of its own.
    options.log?.(`${homeName} replaced ${wroteOver.map(({ name }) => name).join(', ')}. The backup is in ${folder}`)
    untold = {
      homeName,
      folders: new Set(untold?.folders).add(folder),
      items: new Map([...(untold?.items ?? []), ...wroteOver.map((item) => [item.id, item] as const)]),
    }
    tellHeld()
  }
  const tellHeld = (): void => {
    if (!untold || replaced.size === 0) return
    const { homeName, folders, items: held } = untold
    untold = null
    const [first] = folders
    const said: HomeMachineReplaced = {
      homeName,
      count: held.size,
      items: [...held.values()].slice(0, HOME_MACHINE_MAX_NAMED),
      // Several backups are opened at the folder that holds them all.
      backupFolder: folders.size === 1 ? first! : dirname(first!),
    }
    for (const listener of replaced) listener(said)
  }

  // ── Which machine is home ───────────────────────────────────────────────

  const adopt = async (choice: HomeMachineChoice): Promise<void> => {
    const moved = store.read().choice?.environmentId !== choice.environmentId
    const written = store.write({
      choice,
      ...(moved ? { bases: new Map<string, Base>(), lastSyncedAt: null } : {}),
      // The home machine cannot keep its settings to itself.
      ...(choice.environmentId === selfId() ? { takesPart: true } : {}),
    })
    if (moved) waiting = null
    await written
    await announce()
    void tradeWithAll()
    if (moved) void look()
  }

  /** Keep the later of the choice here and another one. */
  const hear = async (choice: HomeMachineChoice | null): Promise<HomeMachineChoice | null> => {
    await store.load()
    const before = store.read().choice
    const later = laterChoice(before, choice)
    // The same choice that comes back from another desktop is not news.
    if (later && (later.chosenAt !== before?.chosenAt || later.environmentId !== before.environmentId))
      await adopt(later)
    return store.read().choice
  }

  /** Ask another desktop. One whose BuildDog is too old is told apart from one that did not answer. */
  const askPeer = async <T>(
    peer: HomeMachinePeer,
    work: (client: StudioClient) => Promise<T>,
    timeoutMs?: number,
  ): Promise<T> => {
    const refusal = homeMachineRefusal()
    if (refusal) throw new HomeAway(refusal)
    // The mesh passes on only the words of an error, so what the machine supports and allows comes back as an answer.
    const answer = await options
      .peers()
      .ask(
        peer.id,
        async (client): Promise<{ value: T } | { notAllowed: string } | null> => {
          if (!client.supports(STUDIO_HOME_MACHINE_CAPABILITY)) return null
          const notAllowed = peerHomeMachineRefusal(client.welcome.policy, peer.machineName)
          return notAllowed ? { notAllowed } : { value: await work(client) }
        },
        timeoutMs,
      )
      .catch((error: unknown) => {
        throw new HomeAway(errorMessage(error))
      })
    // not-copy: only the log has this. The window has words of its own for `needs_update`.
    if (!answer) throw new HomeOutdated(`${peer.machineName} does not support ${STUDIO_HOME_MACHINE_CAPABILITY}`)
    if ('notAllowed' in answer) throw new HomeNotAllowed(answer.notAllowed)
    return answer.value
  }

  const tradeWith = async (peer: HomeMachinePeer): Promise<void> => {
    await store.load()
    const answer = await askPeer(peer, (client) =>
      client.request('homeMachine.trade', {
        commandId: `home-trade:${randomUUID()}`,
        choice: store.read().choice,
      }),
    )
    await hear(readHomeMachineChoice(answer.choice))
  }
  /** Each of the owner's desktops hears the choice. One that is away hears it when it is reached. */
  const tradeWithAll = async (): Promise<void> => {
    await Promise.all(ownersPeers().map((peer) => tradeWith(peer).catch(() => undefined)))
  }

  // ── On the home machine ─────────────────────────────────────────────────

  /** One write at a time, so that two desktops that send the same item are answered in turn. */
  let receiving: Promise<unknown> = Promise.resolve()

  const poke = (): void => {
    for (const peer of ownersPeers())
      void askPeer(peer, (client) =>
        client.request('homeMachine.poke', { commandId: `home-poke:${randomUUID()}` }),
      ).catch(() => undefined)
  }

  /** Remember what this machine has, and answer whether it is something new. */
  const noted = (snapshot: ItemSnapshot): boolean => {
    const all = fingerprint(snapshot)
    const isNew = all !== lastAll
    lastAll = all
    lastSettings = fingerprint(snapshot, isSetting)
    return isNew
  }

  const lookAtHome = async (): Promise<void> => {
    const snapshot = await items.snapshot()
    waiting = tooLargeIn(snapshot.groups, false)
    if (noted(snapshot)) poke()
    await announce()
  }

  const receive = async (sent: HomeMachineSent): Promise<HomeMachineSendAnswer[] | null> => {
    if (!(await isHome())) return null
    const before = await items.snapshot()
    const answers: HomeMachineSendAnswer[] = []
    const taken = new Map<string, HomeMachineContent | null>()
    for (const { id, base, content } of sent.items) {
      if (!isKnownItem(id) || !covers(before.groups, id)) {
        answers.push({ id, result: 'apart' })
        continue
      }
      const checksum = before.items.get(id)?.checksum ?? null
      if (checksum !== base) answers.push({ id, result: 'changed', checksum })
      else taken.set(id, content)
    }
    // What is deleted here is kept first. A file that cannot be kept is not deleted.
    const losing = new Map<string, HomeMachineContent>()
    for (const [id, content] of taken) {
      const held = content === null ? before.items.get(id)?.content() : undefined
      if (held) losing.set(id, held)
    }
    const backup = losing.size > 0 ? createReplacedItems(options.dataDir(), now()) : null
    try {
      await backup?.keep(losing)
    } catch (error) {
      for (const id of losing.keys()) {
        taken.delete(id)
        answers.push({ id, result: 'failed', message: errorMessage(error) })
      }
      losing.clear()
    }
    if (taken.size === 0) return answers
    const failed = await items.apply(taken, sent.home, before)
    await backup
      ?.finish([...losing.keys()].some((id) => !failed.has(id)) ? 'deleted' : 'nothing')
      .catch((error: unknown) => options.log?.(errorMessage(error)))
    const after = await items.snapshot()
    for (const id of taken.keys()) {
      const message = failed.get(id)
      if (message !== undefined) answers.push({ id, result: 'failed', message })
      else answers.push({ id, result: 'taken', checksum: after.items.get(id)?.checksum ?? null })
    }
    if ([...taken.keys()].some((id) => !isSetting(id) && !failed.has(id))) options.onSetupsWritten?.()
    if (noted(after)) poke()
    return answers
  }

  // ── On any other desktop ────────────────────────────────────────────────

  /** What this desktop has that the home machine has not heard of, once the two have met. */
  const unsent = (own: ItemSnapshot): HomeMachineNamedItem[] => {
    const { bases, lastSyncedAt } = store.read()
    if (lastSyncedAt === null) return []
    return [...new Set([...own.items.keys(), ...bases.keys()])]
      .filter((id) => isKnownItem(id) && covers(own.groups, id))
      .filter((id) => (own.items.get(id)?.checksum ?? null) !== (bases.get(id) ?? NO_BASE).own)
      .map((id) => ({ id, name: itemName(id, own.items.get(id)?.content()) }))
  }

  /** One sync with the home machine. True when something changed under it, and it should run again. */
  const syncOnce = async (choice: HomeMachineChoice, peer: HomeMachinePeer): Promise<boolean> => {
    const ask = <T>(work: (client: StudioClient) => Promise<T>, timeoutMs?: number): Promise<T> =>
      askPeer(peer, work, timeoutMs)
    // Between two copies of one build this is a bug, so it is only logged. The next sync tries again.
    // not-copy: only the log has this. The window has words of its own for `away`.
    const notRead = `${peer.machineName} sent settings that could not be read`
    const unreadable = (): HomeAway => new HomeAway(notRead)
    /** Bases are this home machine's alone, so nothing of a sync is kept once another one is chosen. */
    const going = (): void => {
      const { choice: held, takesPart } = store.read()
      if (stopped || !takesPart || held?.environmentId !== choice.environmentId) throw new SyncStopped()
    }

    await tradeWith(peer)
    going()
    const list = readHomeMachineList(await ask((client) => client.request('homeMachine.list', {})))
    if (!list) throw unreadable()
    const own = await items.snapshot()
    const bases = new Map(store.read().bases)
    const atHome = new Map(list.items.map((item) => [item.id, item]))
    const mine = (from: ItemSnapshot, id: string): Checksum => from.items.get(id)?.checksum ?? null
    const baseOf = (id: string): Base => bases.get(id) ?? NO_BASE
    const agree = (id: string, checksum: Checksum, home: Checksum): void => {
      if (checksum === null && home === null) bases.delete(id)
      else bases.set(id, { own: checksum, home })
    }
    // A setup that one side has nothing of was emptied, not deleted file by
    // file. That side joins again, so it is filled from the other one.
    for (const { prefix } of own.groups) {
      if (isSetting(prefix)) continue
      const holds = (ids: Iterable<string>): boolean => [...ids].some((id) => id.startsWith(prefix))
      if (holds(own.items.keys()) && holds(atHome.keys())) continue
      for (const id of [...bases.keys()])
        if (id.startsWith(prefix) && covers(own.groups, id) && covers(list.groups, id)) bases.delete(id)
    }
    const save = (): Promise<void> => {
      going()
      return store.write({ bases: new Map(bases) })
    }

    const sends: string[] = []
    const takes: string[] = []
    for (const id of new Set([...own.items.keys(), ...atHome.keys(), ...bases.keys()])) {
      if (!isKnownItem(id) || !covers(own.groups, id) || !covers(list.groups, id)) continue
      const home = atHome.get(id)?.checksum ?? null
      const step = compareItem(mine(own, id), baseOf(id), home)
      if (step === 'same') agree(id, mine(own, id), home)
      else if (step === 'send') sends.push(id)
      else takes.push(id)
    }
    await save()

    let again = false
    const failedAtHome: Array<HomeMachineNamedItem & { message: string }> = []
    const failedHere: Array<HomeMachineNamedItem & { message: string }> = []

    // A delete goes first, so that a folder can take the place of a file.
    sends.sort((a, b) => Number(own.items.has(a)) - Number(own.items.has(b)))
    for (const batch of batches(sends, (id) => own.items.get(id)?.bytes ?? 0)) {
      going()
      const sent: HomeMachineSent = {
        home: options.home(),
        items: batch.map((id) => ({ id, base: baseOf(id).home, content: own.items.get(id)?.content() ?? null })),
      }
      const { answers } = await ask(async (client) => {
        const uploadId = await sendUpload(client, Buffer.from(JSON.stringify(sent), 'utf8'), {
          mediaType: HOME_MACHINE_SENT_MEDIA_TYPE,
          purpose: 'file',
        })
        return client.request('homeMachine.send', { commandId: `home-send:${randomUUID()}`, uploadId })
      }, CONTENT_TIMEOUT_MS)
      const asked = new Set(batch)
      for (const answer of answers) {
        if (!asked.has(answer.id)) continue
        if (answer.result === 'taken') agree(answer.id, mine(own, answer.id), answer.checksum)
        // Another desktop was first, so both sides changed it.
        else if (answer.result === 'changed') takes.push(answer.id)
        else if (answer.result === 'failed')
          failedAtHome.push({
            id: answer.id,
            name: itemName(answer.id, own.items.get(answer.id)?.content()),
            message: answer.message,
          })
      }
      await save()
    }

    const wroteOver: HomeMachineNamedItem[] = []
    /** What this sync's own writes left here, by item. */
    const wrote = new Map<string, Checksum>()
    let backup: ReplacedItems | null = null
    let backedUp = false
    takes.sort((a, b) => Number(atHome.has(a)) - Number(atHome.has(b)))
    try {
      for (const batch of batches(takes, (id) => atHome.get(id)?.bytes ?? 0)) {
        going()
        const read = readHomeMachineItems(
          await ask((client) => client.request('homeMachine.read', { ids: batch }), CONTENT_TIMEOUT_MS),
        )
        if (!read) throw unreadable()
        const asked = new Set(batch)
        const fresh = await items.snapshot()
        const arrived = new Map<string, HomeMachineItem>()
        const losing = new Map<string, HomeMachineContent>()
        const contested = new Set<string>()
        for (const item of read.items) {
          if (!asked.has(item.id) || !covers(fresh.groups, item.id)) continue
          const here = mine(fresh, item.id)
          const step = compareItem(here, baseOf(item.id), item.checksum)
          // It was edited here since this sync looked, or is back at home as it was: the next round decides.
          if (here !== mine(own, item.id) || step === 'send') again = true
          else if (step === 'same') agree(item.id, here, item.checksum)
          else {
            arrived.set(item.id, item)
            const content = fresh.items.get(item.id)?.content()
            if (content && (step === 'replace' || item.content === null)) losing.set(item.id, content)
            if (content && step === 'replace') contested.add(item.id)
          }
        }
        if (losing.size > 0) {
          backup ??= createReplacedItems(options.dataDir(), now())
          await backup.keep(losing)
        }
        going()
        const failed = await items.apply(
          new Map([...arrived].map(([id, item]) => [id, item.content])),
          read.home,
          fresh,
        )
        const after = await items.snapshot()
        for (const [id, item] of arrived) {
          const named = { id, name: itemName(id, item.content ?? losing.get(id)) }
          const message = failed.get(id)
          wrote.set(id, mine(after, id))
          if (message !== undefined) {
            failedHere.push({ ...named, message })
            continue
          }
          agree(id, mine(after, id), item.checksum)
          if (losing.has(id)) backedUp = true
          // A delete that only the home machine made is kept, and is nothing to tell the person.
          if (contested.has(id)) wroteOver.push(named)
        }
        if ([...arrived.keys()].some((id) => !isSetting(id) && !failed.has(id))) options.onSetupsWritten?.()
        await save()
      }
    } finally {
      const lost = wroteOver.length > 0 ? 'replaced' : backedUp ? 'deleted' : 'nothing'
      await backup?.finish(lost).catch((error: unknown) => options.log?.(errorMessage(error)))
      if (backup && wroteOver.length > 0) tellReplaced(choice.name, wroteOver, backup.folder)
    }

    const end = await items.snapshot()
    noted(end)
    // What was edited here since this sync read it has not been sent, so the sync runs again.
    for (const id of new Set([...own.items.keys(), ...end.items.keys()])) {
      const before = mine(own, id)
      const ends = mine(end, id)
      if (ends !== before && ends !== (wrote.get(id) ?? (wrote.has(id) ? null : before))) again = true
    }
    going()
    await store.write({ lastSyncedAt: now() })
    const bare = ({ id, name }: HomeMachineNamedItem): HomeMachineNamedItem => ({ id, name })
    waiting = [
      ...tooLargeIn(end.groups, false),
      ...tooLargeIn(list.groups, true),
      ...(failedHere.length > 0
        ? [waitingFor('cannot_write', failedHere.map(bare), { message: failedHere[0]!.message })]
        : []),
      ...(failedAtHome.length > 0
        ? [waitingFor('cannot_write', failedAtHome.map(bare), { onHome: true, message: failedAtHome[0]!.message })]
        : []),
    ]
    return again
  }

  /** Sync once if this desktop takes part, and hold how it went. */
  const attempt = async (): Promise<boolean> => {
    if (await isHome()) return false
    const { choice, takesPart } = store.read()
    if (!choice || !takesPart) return false
    const peer = peerOf(choice.environmentId)
    try {
      if (peer) return await syncOnce(choice, peer)
      waiting = [waitingFor('not_paired', unsent(await items.snapshot()))]
    } catch (error) {
      if (error instanceof SyncStopped) return !stopped
      const message = errorMessage(error)
      options.log?.(message)
      const notAllowed = error instanceof HomeNotAllowed
      const reason =
        error instanceof HomeAway || notAllowed ? 'away' : error instanceof HomeOutdated ? 'needs_update' : null
      const refusal = notAllowed ? message : reason === 'away' ? pairedMachinesRefusal() : null
      waiting = reason
        ? [waitingFor(reason, unsent(await items.snapshot()), refusal ? { message: refusal } : {})]
        : [waitingFor('cannot_write', [], { message })]
    }
    return false
  }

  let running: Promise<void> | null = null
  let askedAgain = false
  /** One sync at a time. One that is asked for meanwhile runs after it. */
  const sync = (): Promise<void> => {
    if (running) {
      askedAgain = true
      return running
    }
    running = (async () => {
      try {
        for (let round = 0; round < MAX_ROUNDS && !stopped; round += 1) {
          askedAgain = false
          const again = await attempt()
          await announce()
          if (!again && !askedAgain) break
        }
      } finally {
        running = null
      }
    })()
    return running
  }

  const look = async (): Promise<void> => {
    if (homeMachineRefusal()) return
    await store.load()
    if (stopped || !store.read().choice) return
    try {
      if (await isHome()) await lookAtHome()
      else await sync()
    } catch (error) {
      options.log?.(errorMessage(error))
    }
  }

  /** A setting changed. Most settings are not synced, so the synced ones are compared first. */
  const lookAtSettings = async (): Promise<void> => {
    await store.load()
    if (stopped || !store.read().choice) return
    if (fingerprint(await items.snapshot('settings'), isSetting) !== lastSettings) await look()
  }

  return {
    state,
    async choose(environmentId) {
      await store.load()
      const candidate = (await candidates()).find((each) => each.environmentId === environmentId)
      if (!candidate) return null
      await adopt({
        environmentId: candidate.environmentId,
        name: candidate.name,
        chosenAt: Math.max(now(), (store.read().choice?.chosenAt ?? 0) + 1),
      })
      return state()
    },
    async setTakesPart(takesPart) {
      if (!takesPart && (await isHome())) return null
      await store.load()
      await store.write({ takesPart })
      if (!takesPart) waiting = null
      const next = await announce()
      if (takesPart) void look()
      return next
    },
    trade: hear,
    poked: () => void look(),
    async list() {
      if (!(await isHome())) return null
      const { groups, items: found } = await items.snapshot()
      return { groups, items: [...found].map(([id, { checksum, bytes }]) => ({ id, checksum, bytes })) }
    },
    async read(ids) {
      if (!(await isHome())) return null
      const { groups, items: found } = await items.snapshot()
      const answers = ids
        .filter((id) => isKnownItem(id) && covers(groups, id))
        .map((id): HomeMachineItem => {
          const item = found.get(id)
          return { id, checksum: item?.checksum ?? null, content: item?.content() ?? null }
        })
      return { home: options.home(), items: answers }
    },
    receive(sent) {
      const run = receiving.then(() => receive(sent))
      receiving = run.catch(() => undefined)
      return run
    },
    look,
    onChanged(listener) {
      changed.add(listener)
      return () => changed.delete(listener)
    },
    onReplaced(listener) {
      replaced.add(listener)
      tellHeld()
      return () => replaced.delete(listener)
    },
    start() {
      if (homeMachineRefusal()) return
      stops.push(
        options.peers().onReached((connectionId) => {
          const peer = ownersPeers().find((each) => each.id === connectionId)
          if (!peer) return
          void tradeWith(peer)
            .catch(() => undefined)
            .then(async () => {
              const home = store.read().choice?.environmentId
              if (home && ownersPeers().some((each) => each.id === peer.id && each.environmentId === home)) await look()
              // The machine may be one that can be chosen now.
              else await announce()
            })
        }),
      )
      let settling: ReturnType<typeof setTimeout> | null = null
      const settled = options.onSettingsChanged?.(() => {
        if (settling) clearTimeout(settling)
        settling = setTimeout(() => void lookAtSettings(), options.settleMs ?? SETTLE_MS)
        settling.unref?.()
      })
      const daily = setInterval(() => void look(), DAY_MS)
      daily.unref?.()
      stops.push(() => {
        settled?.()
        if (settling) clearTimeout(settling)
        clearInterval(daily)
      })
      void look()
    },
    stop() {
      stopped = true
      for (const stop of stops.splice(0)) stop()
    },
  }
}
