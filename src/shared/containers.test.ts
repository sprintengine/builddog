import { expect, test } from 'vitest'

import { chatContainerEntriesOf, parseChatContainerEntries, unownedChatContainers } from './containers'
import type { SavedSshEnvironment } from './ssh-environments'

const container = (chat: { workspaceId: string | null } | undefined, working = false) => ({
  container: { ...(chat ? { chat } : {}) },
  working,
})

test('the chat containers that no chat owns: owner unset, never one that a chat owns, nor one being made', () => {
  const unowned = container({ workspaceId: null })
  const owned = container({ workspaceId: 'chat-1' })
  const beingMade = container({ workspaceId: null }, true)
  const byHand = container(undefined)
  const sshMachine = { working: false }
  expect(unownedChatContainers([unowned, owned, beingMade, byHand, sshMachine])).toEqual([unowned])
  expect(unownedChatContainers([owned])).toEqual([])
})

test('a container whose chat was deleted elsewhere is listed once its record forgets the chat, even stopped', () => {
  const chatGone = { container: { chat: { workspaceId: null, environmentId: 'env-1' }, stopped: true }, working: false }
  const resting = {
    container: { chat: { workspaceId: 'chat-1', environmentId: 'env-1' }, stopped: true },
    working: false,
  }
  expect(unownedChatContainers([chatGone, resting])).toEqual([chatGone])
})

test('a container made by hand is told to the server apart from the chat containers, and stays apart when read back', () => {
  const saved = (id: string, container?: Partial<NonNullable<SavedSshEnvironment['container']>>) =>
    ({
      id,
      label: id,
      destination: id,
      resolved: null,
      environmentId: `env-${id}`,
      addedAt: 1,
      ...(container ? { container: { host: { kind: 'local' }, ...container } } : {}),
    }) as unknown as SavedSshEnvironment
  const entries = chatContainerEntriesOf(
    [saved('chat', { chat: { workspaceId: 'chat-1' } }), saved('sandbox', {}), saved('box')],
    () => null,
  )
  expect(entries.map((entry) => [entry.machine, entry.chat])).toEqual([
    ['chat', undefined],
    ['sandbox', false],
  ])
  // Read back by the server, a container made by hand is still one: never carried as a chat's own.
  expect(parseChatContainerEntries(JSON.parse(JSON.stringify(entries))).map((entry) => entry.chat)).toEqual([
    undefined,
    false,
  ])
})

test('the long-lived agents’ container is told apart from every other, and is never offered for deletion', () => {
  const residents = {
    id: 'agents',
    environmentId: 'env-agents',
    container: { host: { kind: 'local' }, residents: true, stopped: true },
  } as unknown as SavedSshEnvironment
  expect(unownedChatContainers([residents])).toEqual([])
  const [entry] = parseChatContainerEntries(JSON.parse(JSON.stringify(chatContainerEntriesOf([residents], () => null))))
  expect(entry).toMatchObject({ machine: 'agents', chat: false, residents: true, stopped: true })
})
