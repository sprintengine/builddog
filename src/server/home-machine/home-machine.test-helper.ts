import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import {
  readHomeMachineSent,
  type HomeMachineReplaced,
  type HomeMachineState,
  type StudioManagedPolicy,
} from '../../../packages/studio-protocol/src/public'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { createAgentLaunchSettingsStore } from '../../main/launch-settings-store'
import { createSettledChatsSettingsStore } from '../../main/settled-chats-settings-store'
import { createTextGenerationSettingsStore } from '../../main/text-generation/text-generation-settings-store'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import { createHomeMachineService, type HomeMachineService } from './home-machine-service'
import { createMachineItems, type MachineItems } from './items'
import { HOME_MACHINE_REPLACED_FOLDER } from './replaced-items'

// Desktops in one process, each with a home folder and a data folder of its
// own under a temporary folder and the real stores in them. They are paired
// through a stand-in for the mesh that calls the other desktop's service as
// its router would. Nothing here touches the real home folder.

export type Desktop = {
  name: string
  environmentId: string
  home: string
  dataDir: string
  service: HomeMachineService
  items: MachineItems
  launch: ReturnType<typeof createAgentLaunchSettingsStore>
  textGeneration: ReturnType<typeof createTextGenerationSettingsStore>
  settledChats: ReturnType<typeof createSettledChatsSettingsStore>
  autoResume: boolean
  setup: AgentSetupMode
  tailnetName: string | null
  /** The desktop is off, or cut off: nobody reaches it, and it reaches nobody. */
  away: boolean
  /** The desktop's BuildDog is from before the home machine. */
  old: boolean
  /** The managed policy that this desktop's BuildDog tells the others of when they connect. */
  policy: StudioManagedPolicy | undefined
  /** What this desktop was granted by each other one, by its name; the owner's own unless a test says. */
  scopes: Map<string, string[]>
  /** The methods that this desktop asked others, in order. */
  asked: string[]
  /** Runs as this desktop asks, before the other one answers. It may throw, as a lost connection does. */
  onAsk: ((method: string, params: Record<string, unknown>) => void | Promise<void>) | null
  replaced: HomeMachineReplaced[]
  /** The desktop's window, which hears what was replaced. It is open unless a test closes it. */
  openWindow(): void
  closeWindow(): void
  logged: string[]
  file(path: string): string
  write(path: string, text: string | Buffer): void
  read(path: string): string | null
  remove(path: string): void
  /** The desktop reaches another one again, as the mesh finds it. */
  reach(other: Desktop): void
  /** Run a sync, or tell the others on the home machine, and wait for it. */
  look(): Promise<void>
  /** Every file that was kept because the home machine's won, by its path in its sync's folder. */
  backups(): Record<string, string>
}

const OWNER = ['machine:operate']

export function desktops<const N extends string>(...names: N[]): Record<N, Desktop> {
  const root = mkdtempSync(join(tmpdir(), 'home-machine-'))
  const all = new Map<string, Desktop>()
  let clock = 1_000_000

  function serve(from: Desktop, to: Desktop): StudioClient {
    const uploads = new Map<string, Buffer[]>()
    const isOwners = tailnetDeviceIsOwners(from.scopes.get(to.name) ?? OWNER)
    const answered = <T>(value: T | null): T => {
      if (value === null) throw new Error('conflict')
      return value
    }
    const request = async (method: string, params: Record<string, never>): Promise<unknown> => {
      from.asked.push(method)
      if (from.away || to.away) throw new Error(`${to.name} is away`)
      await from.onAsk?.(method, params)
      if (method === 'uploads.begin') {
        const uploadId = randomUUID()
        uploads.set(uploadId, [])
        return { uploadId, chunkBytes: 64 * 1024 }
      }
      if (method === 'uploads.append') {
        uploads.get(params.uploadId)!.push(Buffer.from(params.dataBase64, 'base64'))
        return {}
      }
      if (method === 'uploads.discard') return {}
      // The router holds every method to an owner's connection.
      if (!isOwners) throw new Error('owner_required')
      const { service } = to
      // As JSON, the way that it crosses the wire.
      const over = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
      switch (method) {
        case 'homeMachine.trade':
          return over({ choice: await service.trade(params.choice) })
        case 'homeMachine.poke':
          service.poked()
          return {}
        case 'homeMachine.list':
          return over(answered(await service.list()))
        case 'homeMachine.read':
          return over(answered(await service.read(params.ids)))
        case 'homeMachine.send': {
          const sent = readHomeMachineSent(JSON.parse(Buffer.concat(uploads.get(params.uploadId)!).toString('utf8')))
          assert.ok(sent)
          return over({ answers: answered(await service.receive(sent)) })
        }
        default:
          throw new Error(`unexpected ${method}`)
      }
    }
    return { supports: () => !to.old, welcome: { policy: to.policy }, request } as unknown as StudioClient
  }

  for (const name of names) {
    const home = join(root, name, 'home')
    const dataDir = join(root, name, 'data')
    mkdirSync(home, { recursive: true })
    mkdirSync(dataDir, { recursive: true })
    const reached = new Set<(connectionId: string) => void>()
    const agents = join(home, '.builddog', 'agents')
    const launch = createAgentLaunchSettingsStore({ resolveUserDataDir: () => dataDir })
    const textGeneration = createTextGenerationSettingsStore({ resolveUserDataDir: () => dataDir })
    const settledChats = createSettledChatsSettingsStore({ resolveUserDataDir: () => dataDir })
    const desktop: Desktop = {
      items: null as unknown as MachineItems,
      service: null as unknown as HomeMachineService,
      name,
      environmentId: randomUUID(),
      home,
      dataDir,
      launch,
      textGeneration,
      settledChats,
      autoResume: true,
      setup: 'builddog',
      tailnetName: name,
      away: false,
      old: false,
      policy: undefined,
      scopes: new Map(),
      asked: [],
      onAsk: null,
      replaced: [],
      openWindow: () => undefined,
      closeWindow: () => undefined,
      logged: [],
      file: (path) => join(agents, path),
      write(path, text) {
        const file = join(agents, path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
      },
      read: (path) => (existsSync(join(agents, path)) ? readFileSync(join(agents, path), 'utf8') : null),
      remove: (path) => rmSync(join(agents, path), { recursive: true }),
      reach: (other) => reached.forEach((listener) => listener(`to-${other.name}`)),
      look: () => desktop.service.look(),
      backups() {
        const kept = join(dataDir, HOME_MACHINE_REPLACED_FOLDER)
        if (!existsSync(kept)) return {}
        return Object.fromEntries(
          readdirSync(kept, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => join(entry.parentPath, entry.name))
            .map((path) => [
              path
                .slice(kept.length + 1)
                .split('/')
                .slice(1)
                .join('/'),
              readFileSync(path, 'utf8'),
            ]),
        )
      },
    }
    desktop.items = createMachineItems({
      stores: {
        launch,
        textGeneration,
        settledChats,
        usageLimitResumes: {
          ready: Promise.resolve(),
          getAuto: () => desktop.autoResume,
          setAuto: (enabled) => void (desktop.autoResume = enabled),
        },
      },
      context: () => ({ home, env: {}, platform: process.platform, setup: desktop.setup }),
      tailnetName: async () => desktop.tailnetName,
    })
    desktop.service = makeService(desktop, reached)
    all.set(name, desktop)
  }

  function makeService(desktop: Desktop, reached: Set<(connectionId: string) => void>): HomeMachineService {
    const service = createHomeMachineService({
      dataDir: () => desktop.dataDir,
      self: { environmentId: () => desktop.environmentId, name: async () => desktop.name },
      home: () => desktop.home,
      items: desktop.items,
      peers: () => ({
        list: () =>
          [...all.values()]
            .filter((other) => other !== desktop)
            .map((other) => ({
              id: `to-${other.name}`,
              machineName: other.name,
              scopes: desktop.scopes.get(other.name) ?? OWNER,
              environmentId: other.environmentId,
            })),
        ask: async (connectionId, work) => {
          const other = all.get(connectionId.slice('to-'.length))!
          if (desktop.away || other.away) throw new Error(`${other.name} is away`)
          // As the mesh does, which passes on only the words of an error.
          return work(serve(desktop, other)).catch((error: Error) => Promise.reject(new Error(error.message)))
        },
        onReached: (listener) => {
          reached.add(listener)
          return () => reached.delete(listener)
        },
      }),
      onSettingsChanged: (listener) => {
        const stops = [
          desktop.launch.subscribe(() => listener()),
          desktop.textGeneration.subscribe(listener),
          desktop.settledChats.subscribe(listener),
        ]
        return () => stops.forEach((stop) => stop())
      },
      settleMs: 1,
      log: (message) => void desktop.logged.push(message),
      now: () => (clock += 1_000),
    })
    desktop.openWindow = () => {
      desktop.closeWindow = service.onReplaced((said) => desktop.replaced.push(said))
    }
    desktop.openWindow()
    return service
  }

  return Object.fromEntries(all) as Record<N, Desktop>
}

/** Wait until something holds, for what one desktop sets off on another. */
export async function until(holds: () => boolean | Promise<boolean>, what = 'it to hold'): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await holds()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail(`waited too long for ${what}`)
}

/** Choose the home machine, and wait until every desktop has heard it and synced with it. */
export async function makeHome(home: Desktop, ...others: Desktop[]): Promise<void> {
  assert.ok(await home.service.choose(home.environmentId))
  for (const other of others) {
    await until(async () => (await other.service.state()).home?.environmentId === home.environmentId, 'the choice')
    await synced(other)
  }
}

/** Sync until the desktop is up to date. */
export async function synced(...list: Desktop[]): Promise<HomeMachineState[]> {
  const states: HomeMachineState[] = []
  for (const desktop of list) {
    await desktop.look()
    const state = await desktop.service.state()
    assert.equal(state.upToDate, true, `${desktop.name}: ${JSON.stringify(state.waiting)}`)
    states.push(state)
  }
  return states
}
