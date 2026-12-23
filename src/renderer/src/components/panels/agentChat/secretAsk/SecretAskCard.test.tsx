// @vitest-environment jsdom
import React, { act } from 'react'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, onTestFinished, test } from 'vitest'

import { chatWelcome } from '../../../../../../../tests/chat-welcome'
import { testDatabaseAt } from '../../../../../../../tests/studio-database'
import { createAgentSecrets, type AgentSecretDraft } from '../../../../../../server/agent-secrets/agent-secrets'
import { createSecretMask } from '../../../../../../server/agent-secrets/secret-mask'
import { createSnapshotStorage } from '../../../../../../server/db/snapshot-storage'
import { click, typeInto } from '../../../extensions/components/componentsTestKit'
import { ConversationLinkProvider } from '../conversationLinks'
import {
  ConversationTransportProvider,
  readOnlyConversationTransport,
  studioConversationTransport,
  type ConversationTransport,
} from '../conversationTransport'
import type { TranscriptToolEntry } from '../conversationProjection'
import { transcriptCardOf } from '../transcriptCards'

// A secret that a chat's agent asked for, drawn in the chat over the chat's
// own transport, here backed by the Studio's own asks.

const CHAT = { workspaceId: 'ws', agentId: 'agent-1' }
const VALUE = 'made-up-value-93471'
const SITE: AgentSecretDraft = {
  name: 'shop',
  title: 'Shop key',
  reason: 'To list your orders.',
  url: 'https://keys.example.com/new',
  use: { kind: 'site', sites: ['https://api.example.com'] },
  fields: [{ name: 'value', label: 'Shop key', hidden: true, optional: false }],
}

const call = (name: string, input: Record<string, unknown> = { name, title: 'x' }): TranscriptToolEntry => ({
  kind: 'tool',
  id: 'tool-1',
  turnId: 'turn-1',
  name: 'mcp__builddog__secret_ask',
  status: 'done',
  input: input as unknown as TranscriptToolEntry['input'],
})

function studio(options: { canAnswer?: boolean; serves?: boolean } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'secret-ask-card-'))
  const delivered: string[] = []
  const secrets = createAgentSecrets({
    storage: createSnapshotStorage(testDatabaseAt(dataDir), 'agent_secrets'),
    runDir: join(dataDir, 'run'),
    cipher: null,
    mask: createSecretMask(),
    deliver: (_chat, text) => {
      delivered.push(text)
      return { ok: true }
    },
    chatState: () => 'open',
  })
  onTestFinished(() => secrets.dispose())
  const base = studioConversationTransport(() => chatWelcome())
  const transport: ConversationTransport = {
    ...base,
    capabilities: { ...base.capabilities, operate: true },
    followSecretAsks: (_input, follower) => {
      if (options.serves === false) {
        follower.onEnd()
        return () => undefined
      }
      follower.onAccess(options.canAnswer ?? true)
      return secrets.follow(CHAT, (asks) => follower.onAsks(asks))
    },
    saveSecret: ({ name, values }) => secrets.answer(CHAT, name, values, null),
    dismissSecret: ({ name }) => secrets.dismiss(CHAT, name, null),
  }
  return { secrets, transport, delivered }
}

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function render(tool: TranscriptToolEntry, transport: ConversationTransport): Promise<void> {
  const Card = transcriptCardOf(tool)!
  await act(async () =>
    root.render(
      <ConversationTransportProvider value={transport}>
        <ConversationLinkProvider viewKey="view" {...CHAT} cwd="/Users/dev/app" workspaceRoot="/Users/dev/app">
          <Card tool={tool} fallback={<div>tool row</div>} />
        </ConversationLinkProvider>
      </ConversationTransportProvider>,
    ),
  )
}
async function until(text: string): Promise<void> {
  for (let tries = 0; !container.textContent?.includes(text); tries += 1) {
    if (tries > 200) throw new Error(`waited too long for ${text}: ${container.textContent}`)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  }
}
const button = (text: string) => [...container.querySelectorAll('button')].find((each) => each.textContent === text)

test('a person saves what the agent asked for, and forgets it', async () => {
  const { secrets, transport, delivered } = studio()
  await secrets.ask(CHAT, SITE)
  await render(call('shop'), transport)
  await until('To list your orders.')
  expect(container.textContent).toContain('BuildDog sends this only to api.example.com. The agent never sees it.')
  expect(button('keys.example.com')).toBeDefined()
  expect(button('Save')!.disabled).toBe(true)
  const box = container.querySelector('input')!
  expect(box.type).toBe('password')
  typeInto(box, VALUE)
  await act(async () => click(button('Save')!))
  await until('You saved “Shop key”.')
  expect(container.innerHTML).not.toContain('93471')
  expect(container.querySelector('input')).toBeNull()
  expect(delivered.join()).not.toContain('93471')
  await act(async () => click(button('Forget it')!))
  await until('“Shop key” was deleted.')
})

test('a file ask says that the agent can read it, keeps a visible name visible, and can be declined', async () => {
  const { secrets, transport, delivered } = studio()
  await secrets.ask(CHAT, {
    ...SITE,
    name: 'login',
    use: { kind: 'file' },
    fields: [
      { name: 'user', label: 'User name', hidden: false, optional: false },
      { name: 'password', label: 'Password', hidden: true, optional: false },
    ],
  })
  await render(call('login'), transport)
  await until('The agent and its commands can read this.')
  expect([...container.querySelectorAll('input')].map((each) => each.type)).toEqual(['text', 'password'])
  await act(async () => click(button('Don’t give it')!))
  await until('You didn’t give “Shop key”.')
  expect(delivered).toHaveLength(1)
})

test('one that may only read the chat sees the ask and no box; a Studio with no asks shows the tool row', async () => {
  const reading = studio({ canAnswer: false })
  await reading.secrets.ask(CHAT, SITE)
  await render(call('shop'), reading.transport)
  await until('Nobody has answered this yet.')
  expect(container.querySelector('input')).toBeNull()
  expect(button('Save')).toBeUndefined()

  // A view of a chat whose machine is away: the read-only transport reads the window's own services too.
  Object.assign(window, { api: {} })
  const answering = studio()
  await answering.secrets.ask(CHAT, SITE)
  await render(call('shop'), readOnlyConversationTransport(answering.transport))
  await until('Nobody has answered this yet.')
  expect(container.querySelector('input')).toBeNull()

  await render(call('shop'), studio({ serves: false }).transport)
  await until('tool row')
  await render(call('missing'), answering.transport)
  await until('tool row')
})

test('only a call that asks is a card', () => {
  expect(transcriptCardOf(call('shop', { name: 'shop' }))).toBeNull()
  expect(transcriptCardOf({ ...call('shop'), outputStatus: 'error' })).toBeNull()
  expect(transcriptCardOf({ ...call('shop'), name: 'mcp__other__secret_ask' })).toBeNull()
})
