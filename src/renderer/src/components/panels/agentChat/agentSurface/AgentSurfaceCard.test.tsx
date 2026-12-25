// @vitest-environment jsdom
import React, { act } from 'react'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { chatWelcome } from '../../../../../../../tests/chat-welcome'
import { testDatabaseAt } from '../../../../../../../tests/studio-database'
import { createAgentSurfaces } from '../../../../../../server/agent-surfaces/agent-surfaces'
import { click } from '../../../extensions/components/componentsTestKit'
import { ConversationLinkProvider } from '../conversationLinks'
import {
  ConversationTransportProvider,
  studioConversationTransport,
  type ConversationTransport,
} from '../conversationTransport'
import type { TranscriptToolEntry } from '../conversationProjection'
import { AgentSurfaceCard } from './AgentSurfaceCard'
import { agentSurfaceIdOf, agentSurfaceLine } from './agentSurfaceModel'

// A surface that a chat's agent drew, drawn in the chat over the chat's own
// transport, here backed by the Studio's own surfaces: the card draws it
// while the call runs, a press answers an ask, and a connection that may only
// read the chat sees the surface without being able to press it.

const CHAT = { workspaceId: 'ws', agentId: 'agent-1' }
const COMPONENTS = [
  { id: 'root', component: 'Stack', children: ['title', 'go'] },
  { id: 'title', component: 'Text', text: 'Deploy to staging?' },
  { id: 'go', component: 'Button', text: 'Deploy', onPress: { event: { name: 'deploy' } } },
]

// The window's Studio is looked up by its bridge, for the managed policy.
;(window as unknown as { api?: object }).api ??= {}

function asking(surfaceId: string, status: TranscriptToolEntry['status'] = 'running'): TranscriptToolEntry {
  return {
    kind: 'tool',
    id: 'tool-1',
    turnId: 'turn-1',
    name: 'mcp__builddog__surface_ask',
    status,
    input: { surfaceId, components: COMPONENTS } as unknown as TranscriptToolEntry['input'],
  }
}

/** The chat's transport over a Studio's surfaces, as one connection: its grant may press, or may only read. */
function studioSurfaces(canPress: boolean) {
  const delivered: string[] = []
  const follows = { opened: 0, closed: 0 }
  const surfaces = createAgentSurfaces({
    database: testDatabaseAt(mkdtempSync(join(tmpdir(), 'agent-surface-card-'))),
    deliver: (_chat, text) => {
      delivered.push(text)
      return { ok: true }
    },
  })
  const base = studioConversationTransport(() => chatWelcome())
  const transport: ConversationTransport = {
    ...base,
    capabilities: { ...base.capabilities, operate: true },
    followAgentSurface: ({ surfaceId }, follower) => {
      follower.onAccess(canPress)
      follows.opened += 1
      const opened = surfaces.open({
        connectionId: 'c1',
        chat: CHAT,
        surfaceId,
        invoker: () => ({ name: null, mayAnswer: canPress }),
        push: (payload) => follower.onPayload(payload),
      })
      return () => {
        follows.closed += 1
        if (opened.ok) opened.close()
      }
    },
    actOnAgentSurface: async ({ viewer, up }) => surfaces.act('c1', viewer, up),
  }
  return { surfaces, transport, delivered, follows }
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

async function render(tool: TranscriptToolEntry | null, transport: ConversationTransport): Promise<void> {
  await act(async () =>
    root.render(
      <ConversationTransportProvider value={transport}>
        <ConversationLinkProvider viewKey="view" {...CHAT} cwd="/Users/dev/app" workspaceRoot="/Users/dev/app">
          {tool ? <AgentSurfaceCard tool={tool} fallback={<div>tool row</div>} /> : null}
        </ConversationLinkProvider>
      </ConversationTransportProvider>,
    ),
  )
}

async function until(ready: () => boolean): Promise<void> {
  for (let tries = 0; !ready(); tries += 1) {
    if (tries > 200) throw new Error(`waited too long: ${container.textContent}`)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  }
}

const deploy = () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Deploy')

test('an ask is drawn while the agent waits, and a press answers it', async () => {
  const studio = studioSurfaces(true)
  // The call is in the chat before the Studio has checked the surface.
  await render(asking('ship'), studio.transport)
  const waiting = studio.surfaces.show(CHAT, { surfaceId: 'ship', components: COMPONENTS, data: {}, mode: 'ask' })
  await waiting
  const answer = studio.surfaces.wait(CHAT, 'ship', 5_000)
  await until(() => deploy() !== undefined)
  expect(container.textContent).toContain('Deploy to staging?')

  click(deploy()!)
  const answered = await answer
  expect('kind' in answered && answered.kind).toBe('answered')
  await until(() => container.textContent?.includes('You chose “Deploy”.') ?? false)
  expect(studio.delivered).toEqual([])
})

test('a connection that may only read the chat sees the surface and cannot press it', async () => {
  const studio = studioSurfaces(false)
  await studio.surfaces.show(CHAT, { surfaceId: 'look', components: COMPONENTS, data: {}, mode: 'show' })
  await render(asking('look', 'done'), studio.transport)
  await until(() => deploy() !== undefined)
  click(deploy()!)
  await act(async () => studio.surfaces.settled())
  expect(studio.delivered).toEqual([])
  expect(container.querySelector('[inert]')).not.toBeNull()
})

test('a call that names no surface is its tool row', async () => {
  const studio = studioSurfaces(true)
  await render({ ...asking('x'), input: {} }, studio.transport)
  expect(container.textContent).toBe('tool row')
})

test('the line under a surface says what came of a press', () => {
  expect(agentSurfaceIdOf({ input: {}, output: JSON.stringify({ ok: true, surfaceId: 'plan' }) })).toBe('plan')
  expect(agentSurfaceLine({ state: 'open', mode: 'show' })).toBe(null)
  expect(agentSurfaceLine({ state: 'answered', choice: { label: 'Yes', by: 'Pixel', at: 1 } })).toBe(
    'Pixel chose “Yes”.',
  )
  expect(agentSurfaceLine({ state: 'open', mode: 'show', sent: { label: 'Go', by: null, at: 1, waiting: true } })).toBe(
    'Sent “Go”. The agent sees it when it finishes.',
  )
  expect(agentSurfaceLine({ state: 'closed' })).toBe('The agent closed this.')
})

test('a card that scrolls out of view and back keeps its session, which ends with the chat’s view', async () => {
  const studio = studioSurfaces(true)
  await studio.surfaces.show(CHAT, { surfaceId: 'kept', components: COMPONENTS, data: {}, mode: 'show' })
  await render(asking('kept', 'done'), studio.transport)
  await until(() => deploy() !== undefined)
  // The transcript unmounts the row, and draws it again when it scrolls back.
  await render(null, studio.transport)
  await render(asking('kept', 'done'), studio.transport)
  expect(deploy()).toBeDefined()
  expect(studio.follows).toEqual({ opened: 1, closed: 0 })
  act(() => root.unmount())
  expect(studio.follows).toEqual({ opened: 1, closed: 1 })
  root = createRoot(container)
})
