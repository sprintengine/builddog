import { expect, test } from 'vitest'

import type { ConversationCommand, ConversationCommandCatalog } from '../../shared/conversation/commands'
import type { ConversationCommandsDiskCache } from './disk-cache'
import { conversationCommandsFor, publishConversationCommands } from './registry'
import { createConversationCommandsService } from './service'

// The registry is process-wide, so each test asks about a folder of its own.
let folders = 0
const folder = () => `/Users/dev/service-${++folders}`

const row = (name: string): ConversationCommand => ({ name, source: 'cli' })

/** A probe that publishes what it is handed, when the test says so. */
function controlledProbe() {
  const asked: Array<{ cli: string; cwd: string; cliRuntimes?: unknown }> = []
  const pending: Array<() => void> = []
  const probe = (input: { cli: string; cwd: string; cliRuntimes?: unknown }) => {
    asked.push(input)
    return new Promise<ConversationCommand[] | null>((resolve) => {
      pending.push(() => {
        const commands = [row(`fresh-${asked.length}`)]
        publishConversationCommands({ cli: input.cli, cwd: input.cwd, commands })
        resolve(commands)
      })
    })
  }
  return { probe, asked, answer: () => pending.shift()?.() }
}

function memoryCache(stored: ConversationCommandCatalog[]) {
  const recorded: ConversationCommandCatalog[] = []
  const cache: ConversationCommandsDiskCache = {
    load: async () => stored,
    record: (catalog) => recorded.push(catalog),
    flush: async () => undefined,
  }
  return { cache, recorded }
}

test('a cached list is served at once and a refresh started behind it', async () => {
  const cwd = folder()
  const { probe, asked, answer } = controlledProbe()
  const { cache, recorded } = memoryCache([{ cli: 'claude-code', cwd, commands: [row('cached')], fetchedAt: 1 }])
  const service = createConversationCommandsService({ probe, cache, now: () => 10 * 60_000 })
  const first = await service.list({ cli: 'claude-code', cwd })
  expect(first.commands).toEqual([row('cached')])
  expect(first.fetchedAt).toBe(1)
  expect(asked).toHaveLength(1)
  answer()
  await Promise.resolve()
  expect(conversationCommandsFor('claude-code', cwd).commands).toEqual([row('fresh-1')])
  // Every good list is written back to the cache.
  expect(recorded.at(-1)?.commands).toEqual([row('fresh-1')])
  await service.dispose()
})

test('a fresh list is served without asking the CLI again, unless a refresh is asked for', async () => {
  const cwd = folder()
  const { probe, asked } = controlledProbe()
  publishConversationCommands({ cli: 'claude-code', cwd, commands: [row('known')], fetchedAt: 1_000 })
  const service = createConversationCommandsService({ probe, now: () => 2_000 })
  expect((await service.list({ cli: 'claude-code', cwd })).commands).toEqual([row('known')])
  expect(asked).toHaveLength(0)
  await service.list({ cli: 'claude-code', cwd, refresh: true })
  expect(asked).toHaveLength(1)
})

test('a list nothing is known about waits for the probe, and two asks share one probe', async () => {
  const cwd = folder()
  const { probe, asked, answer } = controlledProbe()
  const service = createConversationCommandsService({
    probe,
    cliRuntimes: () => ({ 'claude-code': { command: '/Users/dev/bin/claude' } }),
  })
  const first = service.list({ cli: 'claude-code', cwd })
  const second = service.list({ cli: 'claude-code', cwd })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(asked).toEqual([
    { cli: 'claude-code', cwd, cliRuntimes: { 'claude-code': { command: '/Users/dev/bin/claude' } } },
  ])
  answer()
  expect((await first).commands).toEqual([row('fresh-1')])
  expect((await second).commands).toEqual([row('fresh-1')])
})

test('a probe slower than the cold wait is answered with what there is, and pushes its list later', async () => {
  const cwd = folder()
  const { probe, answer } = controlledProbe()
  const service = createConversationCommandsService({ probe, coldWaitMs: 5 })
  expect(await service.list({ cli: 'codex', cwd })).toEqual({ cli: 'codex', cwd, commands: [], fetchedAt: 0 })
  answer()
  await Promise.resolve()
  expect(conversationCommandsFor('codex', cwd).commands).toEqual([row('fresh-1')])
})

test('a peek answers with what is held and never asks the CLI', async () => {
  const cwd = folder()
  const { probe, asked } = controlledProbe()
  const service = createConversationCommandsService({ probe, coldWaitMs: 5 })
  expect((await service.list({ cli: 'claude-code', cwd, probe: false })).fetchedAt).toBe(0)
  publishConversationCommands({ cli: 'claude-code', cwd, commands: [row('held')], fetchedAt: 1 })
  expect((await service.list({ cli: 'claude-code', cwd, probe: false })).commands).toEqual([row('held')])
  expect(asked).toHaveLength(0)
  await service.dispose()
})

test('no more than two CLIs are asked at once; the rest wait their turn', async () => {
  const { probe, asked, answer } = controlledProbe()
  const service = createConversationCommandsService({ probe, coldWaitMs: 1 })
  const folders = [folder(), folder(), folder()]
  await Promise.all(folders.map((cwd) => service.list({ cli: 'claude-code', cwd })))
  expect(asked.map((input) => input.cwd)).toEqual(folders.slice(0, 2))
  answer()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(asked.map((input) => input.cwd)).toEqual(folders)
  answer()
  answer()
  await service.dispose()
})

test('a failed list is asked for again only after a rest, or when a refresh is asked for', async () => {
  const cwd = folder()
  let clock = 1_000
  const asked: string[] = []
  const probe = async (input: { cli: string; cwd: string }) => {
    asked.push(input.cwd)
    publishConversationCommands({ cli: input.cli, cwd: input.cwd, commands: [], error: 'Not signed in.' })
    return null
  }
  const service = createConversationCommandsService({ probe, now: () => clock, retryMs: 60_000, coldWaitMs: 0 })
  expect((await service.list({ cli: 'claude-code', cwd })).error).toBe('Not signed in.')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(asked).toHaveLength(1)
  // Every open of the menu within the rest is answered with the failure.
  clock += 30_000
  await service.list({ cli: 'claude-code', cwd })
  await service.list({ cli: 'claude-code', cwd })
  expect(asked).toHaveLength(1)
  await service.list({ cli: 'claude-code', cwd, refresh: true })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(asked).toHaveLength(2)
  clock += 61_000
  await service.list({ cli: 'claude-code', cwd })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(asked).toHaveLength(3)
})

test("each list goes out dressed with its skills' artwork, and the registry and the cache keep it bare", async () => {
  const cwd = folder()
  const { cache, recorded } = memoryCache([])
  const skill: ConversationCommand = { name: 'telegram:send', source: 'skill' }
  const service = createConversationCommandsService({
    probe: async () => null,
    cache,
    now: () => 0,
    decorate: async (catalog) => ({
      ...catalog,
      commands: catalog.commands.map((command) =>
        command.source === 'skill' ? { ...command, pluginArtwork: { icon: '🛰️' } } : command,
      ),
    }),
  })
  publishConversationCommands({ cli: 'claude-code', cwd, commands: [skill, row('review')] })
  const listed = await service.list({ cli: 'claude-code', cwd, probe: false })
  expect(listed.commands).toEqual([{ ...skill, pluginArtwork: { icon: '🛰️' } }, row('review')])
  expect(conversationCommandsFor('claude-code', cwd).commands).toEqual([skill, row('review')])
  expect(recorded.at(-1)?.commands).toEqual([skill, row('review')])
  await service.dispose()
})

test('a push is dressed before it goes out, and an older push still being dressed never lands after a newer one', async () => {
  const cwd = folder()
  const releases: Array<() => void> = []
  const service = createConversationCommandsService({
    probe: async () => null,
    decorate: (catalog) =>
      new Promise((resolve) =>
        releases.push(() => resolve({ ...catalog, error: `dressed ${catalog.commands[0]?.name}` })),
      ),
  })
  const pushed: ConversationCommandCatalog[] = []
  const stop = service.onChanged((catalog) => {
    if (catalog.cwd === cwd) pushed.push(catalog)
  })
  // A second follower shares the same dressing rather than starting its own.
  const alsoPushed: ConversationCommandCatalog[] = []
  const stopAlso = service.onChanged((catalog) => {
    if (catalog.cwd === cwd) alsoPushed.push(catalog)
  })
  publishConversationCommands({ cli: 'claude-code', cwd, commands: [row('first')] })
  publishConversationCommands({ cli: 'claude-code', cwd, commands: [row('second')] })
  // The newer one finishes first; the older one, finishing after, is dropped.
  releases[1]()
  releases[0]()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(pushed.map((catalog) => catalog.error)).toEqual(['dressed second'])
  expect(alsoPushed).toEqual(pushed)
  expect(releases).toHaveLength(2)
  stop()
  stopAlso()
  await service.dispose()
})

test('a list the dressing fails on goes out as the registry holds it', async () => {
  const cwd = folder()
  const service = createConversationCommandsService({
    probe: async () => null,
    decorate: async () => {
      throw new Error('scans unreadable')
    },
  })
  publishConversationCommands({ cli: 'claude-code', cwd, commands: [row('review')] })
  expect((await service.list({ cli: 'claude-code', cwd, probe: false })).commands).toEqual([row('review')])
  await service.dispose()
})
