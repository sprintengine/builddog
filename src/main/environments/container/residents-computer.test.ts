import { expect, test, vi } from 'vitest'

import type { DockerStatus, SavedContainer } from '../../../shared/containers'
import { placeLine } from '../../../shared/containers'
import { copy } from '../../../shared/copy'
import type { BackgroundWork } from '../../../server/core/background-work'
import type { SavedSshEnvironment } from '../../../shared/ssh-environments'
import type { DockerDriver } from './docker-driver'
import { ResidentsComputer, type ResidentsMachines } from './residents-computer'

// The life of the long-lived agents' container, with a stand-in for Docker and
// for the machines' connections (docs/design/long-lived-agents.md).

const said = copy.main.environments.container.residentsComputer
type Machine = SavedSshEnvironment & { state: string; container: SavedContainer }

function setup() {
  const calls: string[] = []
  let saved: Machine | null = null
  const heard = { changed: () => {}, connected: (_: { id: string }) => {}, used: (_: string) => {} }
  const world = {
    calls,
    heard,
    now: 1_000,
    tag: 'builddog-agent:one',
    availability: 'on' as 'on' | 'off' | 'policy',
    agent: 'claude-code',
    browser: true,
    working: false,
    work: { schedules: [], watches: [], messages: 0, resumes: 0, compactions: 0, terminals: 0 } as BackgroundWork,
    // What the stand-in Docker does next.
    inDocker: false,
    buildFails: null as string | null,
    runFails: false,
    stopFails: false,
    loginsStay: false,
    docker: { state: 'ready', words: '', imageReady: false, canStart: null } as DockerStatus,
    beforeRun: async () => {},
    saved: () => saved,
  }
  const set = (patch: Partial<SavedContainer>, state = saved!.state) => {
    saved = { ...saved!, state, container: { ...saved!.container, ...patch } }
    heard.changed()
  }
  const docker = {
    run: async (input: { image: string; env?: Record<string, string> }) => {
      await world.beforeRun()
      calls.push(`run ${input.image} browser=${input.env?.BUILDDOG_RESIDENTS_BROWSER}`)
      if (world.runFails) return { ok: false, timedOut: false, said: 'no space' }
      world.inDocker = true
      return { ok: true }
    },
    prepareLogins: async () => ({ ok: true }),
    stop: async () => ({ stopped: world.inDocker ? 'yes' : 'absent', said: '' }),
    remove: async (_name: string, _context: unknown, options: { keepHome?: boolean }) => {
      calls.push(options.keepHome ? 'remove, home kept' : 'remove with its home')
      const removed = world.inDocker ? 'yes' : 'absent'
      world.inDocker = false
      return { removed, timedOut: false, said: '' }
    },
    removeResidentsLogins: async (volume: string) => {
      calls.push(`remove ${volume}`)
      return world.loginsStay ? { ok: false, timedOut: false, said: 'in use' } : { ok: true }
    },
  } as unknown as DockerDriver
  const machines: ResidentsMachines = {
    list: () => (saved ? [saved] : []),
    addContainer: (entry) => {
      saved = { ...entry, state: 'idle' }
      heard.changed()
    },
    updateContainer: (_id, patch) => set(patch),
    docker: () => docker,
    startResidentsContainer: async (id) => {
      if (!world.inDocker) return { ok: false, message: 'no such container' }
      calls.push('start')
      set({ stopped: false }, 'connected')
      heard.connected({ id })
      return { ok: true }
    },
    stopResidentsContainer: async () => {
      calls.push('stop')
      if (world.stopFails) {
        set({}, 'idle')
        return { ok: false, message: 'no answer' }
      }
      set({ stopped: true }, 'idle')
      return { ok: true }
    },
    rest: () => set({}, 'idle'),
    forget: async () => {
      saved = null
      heard.changed()
      return { ok: true }
    },
    connection: () =>
      saved?.state === 'connected'
        ? {
            environmentId: 'env-agents',
            owner: {
              supports: () => true,
              request: async (method: string) => {
                if (method === 'computer.close') return void calls.push('close the browser')
                return { working: world.working, ...world.work }
              },
            } as never,
          }
        : null,
    onChanged: (listener) => (heard.changed = listener),
    onConnected: (listener) => (heard.connected = listener),
    onChatContainerUsed: (listener) => (heard.used = listener),
  }
  const computer = new ResidentsComputer({
    machines,
    containers: {
      status: async () => world.docker,
      ensureBuilt: async (_host, _image, onBuilding) => {
        onBuilding()
        if (world.buildFails) return { ok: false, message: world.buildFails }
        return { ok: true, context: 'colima', engine: null }
      },
      installAgent: async (_id, cli) => {
        calls.push(`install ${cli}`)
        set({ agents: [...(saved!.container.agents ?? []), cli] })
        return { ok: true }
      },
    },
    image: () => ({ tag: world.tag, dockerfile: '', agents: [], refused: [] }),
    volumes: { loginsVolume: 'builddog-logins-residents', agentsVolume: 'builddog-agents' },
    availability: () => world.availability,
    browserAllowed: () => world.browser,
    agent: () => world.agent,
    hostLabel: 'this Mac',
    now: () => world.now,
  })
  return { computer, world, calls }
}

const MADE = ['run builddog-agent:one browser=1', 'start', 'install claude-code']

test('two calls at once make one container, and every step is said', async () => {
  const { computer, calls } = setup()
  expect(computer.state().state).toBe('none')
  const heard: string[] = []
  computer.onChanged((state) => heard.push(`${state.state}: ${state.steps.at(-1) ?? ''}`))
  const woken = await Promise.all([computer.ensure(), computer.ensure()])
  expect(woken).toEqual([
    { ok: true, environmentId: 'env-agents' },
    { ok: true, environmentId: 'env-agents' },
  ])
  expect(calls).toEqual(MADE)
  expect(heard).toContain(`making: ${said.building('this Mac')}`)
  expect(heard.at(-1)).toBe('running: ')
  expect(computer.saved()?.container).toMatchObject({ residents: true, provisioning: false, context: 'colima' })
})

test('whether it could run is asked of Docker, and makes nothing', async () => {
  const { computer, world, calls } = setup()
  expect(await computer.canRun()).toEqual({ problem: null })
  world.docker = { ...world.docker, state: 'missing' }
  expect(await computer.canRun()).toEqual({ problem: { words: placeLine(world.docker), canFix: true } })
  // A build with no server to put in a container cannot be helped by anything done with Docker.
  world.docker = { ...world.docker, noServer: true }
  expect(await computer.canRun()).toEqual({ problem: { words: said.thisBuildCannot, canFix: false } })
  expect(calls).toEqual([])
  expect(computer.saved()).toBeNull()
})

test('one that sleeps is started, and nothing is made or installed again', async () => {
  const { computer, calls } = setup()
  await computer.ensure()
  await computer.stop()
  expect(computer.state().state).toBe('stopped')
  calls.length = 0
  expect((await computer.ensure()).ok).toBe(true)
  expect(calls).toEqual(['start'])
})

test('another image makes it again on the same home once no agent works, and never under one that does', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  const before = computer.saved()!.container.name
  world.tag = 'builddog-agent:two'
  world.working = true
  calls.length = 0
  expect((await computer.ensure()).ok).toBe(true)
  expect(calls).toEqual([])
  world.working = false
  expect((await computer.ensure()).ok).toBe(true)
  expect(calls).toEqual([
    'close the browser',
    'remove, home kept',
    'run builddog-agent:two browser=1',
    'start',
    'install claude-code',
  ])
  expect(computer.saved()!.container.name).toBe(before)
})

test('an update installs every agent CLI that it had again, for the chats that began on another one', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  world.agent = 'codex'
  await computer.ensure()
  world.tag = 'builddog-agent:two'
  calls.length = 0
  expect(await computer.ensure()).toMatchObject({ ok: true })
  expect(calls.filter((call) => call.startsWith('install'))).toEqual(['install codex', 'install claude-code'])
})

test('a policy that takes the browser away makes it again without one', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  world.browser = false
  await computer.ensure()
  expect(calls).toContain('run builddog-agent:one browser=0')
})

test('an update that cannot be built leaves it running as it was', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  await computer.stop()
  world.tag = 'builddog-agent:two'
  world.buildFails = 'No network.'
  calls.length = 0
  expect((await computer.ensure()).ok).toBe(true)
  expect(calls).toEqual(['start'])
  expect(computer.saved()!.container.image).toBe('builddog-agent:one')
})

test('a making that failed says why, and the next wake makes it on the same record', async () => {
  const { computer, world } = setup()
  world.runFails = true
  expect(await computer.ensure()).toEqual({ ok: false, message: said.didNotStart('no space') })
  expect(computer.state()).toMatchObject({ state: 'failed', problem: said.didNotStart('no space') })
  const { id } = computer.saved()!
  world.runFails = false
  expect((await computer.ensure()).ok).toBe(true)
  expect(computer.saved()!.id).toBe(id)
  expect(computer.state()).toEqual({ state: 'running', steps: [], problem: null })
})

test('one that somebody removed from Docker is made again on its home', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  await computer.stop()
  world.inDocker = false
  calls.length = 0
  expect((await computer.ensure()).ok).toBe(true)
  expect(calls).toEqual(['remove, home kept', ...MADE])
})

test('a stop while it is being made ends with it stopped, and a wake after that starts it', async () => {
  const { computer, world, calls } = setup()
  let stops: Promise<unknown[]> | null = null
  world.beforeRun = async () => {
    stops ??= Promise.all([computer.stop(), computer.stop()])
  }
  expect(await computer.ensure()).toEqual({ ok: false, message: said.stoppedMeanwhile })
  await stops
  expect(computer.state()).toMatchObject({ state: 'stopped', problem: null })
  expect(calls.filter((each) => each === 'stop')).toHaveLength(1)
  await Promise.all([computer.stop(), computer.stop()])
  expect((await computer.ensure()).ok).toBe(true)
})

test('it rests after half an hour in which nothing happened, with its browser closed first', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  const later = (minutes: number) => ((world.now += minutes * 60_000), computer.check())
  world.working = true
  await later(40)
  world.working = false
  await later(29)
  world.heard.used(computer.saved()!.id)
  await later(29)
  expect(computer.state().state).toBe('running')
  calls.length = 0
  await later(1)
  expect(calls).toEqual(['close the browser', 'stop'])
  expect(computer.state().state).toBe('stopped')
})

test('it stays up while an agent waits for a pull request, for a scheduled run or for a compaction', async () => {
  const waits: Partial<BackgroundWork>[] = [
    { watches: [{ url: 'https://github.com/acme/app/pull/1', title: 'Fix the build' }] },
    { schedules: [{ id: 'run-1', title: 'Look again', nextRunAt: 90_000_000 }] },
    { compactions: 1 },
  ]
  for (const wait of waits) {
    const { computer, world, calls } = setup()
    await computer.ensure()
    const nothing = world.work
    world.work = { ...nothing, ...wait }
    world.now += 31 * 60_000
    await computer.check()
    expect(calls, JSON.stringify(wait)).toEqual(MADE)
    world.work = nothing
    world.now += 31 * 60_000
    await computer.check()
    expect(calls).toEqual([...MADE, 'close the browser', 'stop'])
  }
})

test('one that Docker did not stop is tried again at the next look, and left alone once it is used', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  world.stopFails = true
  calls.length = 0
  world.now += 31 * 60_000
  await computer.check()
  await computer.check()
  expect(calls.filter((call) => call === 'stop')).toHaveLength(2)
  expect((await computer.ensure()).ok).toBe(true)
  await computer.check()
  expect(calls.filter((call) => call === 'stop')).toHaveLength(2)
  world.now += 31 * 60_000
  world.stopFails = false
  await computer.check()
  await computer.check()
  expect(calls.filter((call) => call === 'stop')).toHaveLength(3)
  expect(computer.state().state).toBe('stopped')
})

test('while agents are off it is not woken, and one that runs is stopped', async () => {
  const { computer, world, calls } = setup()
  await computer.ensure()
  world.availability = 'off'
  await computer.check()
  expect(calls.at(-1)).toBe('stop')
  expect(await computer.ensure()).toEqual({ ok: false, message: said.off })
  world.availability = 'policy'
  expect(await computer.ensure()).toEqual({ ok: false, message: said.offByPolicy })
  expect(computer.state()).toMatchObject({ state: 'stopped', problem: null })
})

test('deleting it takes its home and its logins, and can be tried again when the logins stay', async () => {
  const { computer, world, calls } = setup()
  expect(await computer.remove()).toEqual({ ok: true })
  await computer.ensure()
  calls.length = 0
  world.loginsStay = true
  expect(await computer.remove()).toEqual({ ok: false, message: said.loginsWereNotDeleted('in use') })
  world.loginsStay = false
  expect(await computer.remove()).toEqual({ ok: true })
  expect(calls.slice(0, 2)).toEqual(['remove with its home', 'remove builddog-logins-residents'])
  expect(world.saved()).toBeNull()
  expect(computer.state()).toEqual({ state: 'none', steps: [], problem: null })
})

test('it is looked at again only once the look before has finished, and never after the end', async () => {
  const { computer } = setup()
  vi.useFakeTimers()
  try {
    let finish = () => {}
    const looks = vi.spyOn(computer, 'check').mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    computer.begin()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(looks).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(looks).toHaveBeenCalledTimes(2)
    // The app quits while it is being looked at.
    computer.end()
    finish()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(looks).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
