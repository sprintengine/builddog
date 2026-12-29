// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'

vi.mock('../../agentPanelChunks', () => ({
  AgentChatView: ({ agentId }: { agentId: string }) => <div data-testid="chat-beside">{agentId}</div>,
}))

import { ConversationLinkProvider } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { ConversationTransportProvider, type ConversationTransport } from '../conversationTransport'
import { putSubagentViews, readSubagentViews } from '../subagentViewStack'
import { ArtifactCard } from './ArtifactCard'
import ArtifactDialog from './ArtifactDialog'
import {
  ArtifactOwnerContext,
  closeArtifact,
  lendToArtifacts,
  openArtifact,
  useHeldByArtifact,
  useOpenedArtifact,
  type ArtifactOwner,
} from './openArtifact'

// A chat of another machine, named by its route: a card and an open artifact
// read it over the chat's own transport and nothing else.
const owner: ArtifactOwner = {
  workspaceId: 'view-1',
  rootAgentId: 'agent-1',
  chat: { environment: { route: 'paired:mac-mini', name: 'mac-mini' }, chatId: 'chat-1', listed: {} },
}
const key = { workspaceId: 'view-1', agentId: 'agent-1', workspaceRoot: '/repo' }

const version = (n: number, note?: string) => ({ version: n, at: n, ...(note ? { note } : {}) })
const artifact = (over: Partial<StudioArtifact> = {}) =>
  ({
    id: 'plan',
    title: 'Launch plan',
    format: 'document',
    versions: [version(2, 'Shorter'), version(1)],
    ...over,
  }) as StudioArtifact

let say: (artifacts: readonly StudioArtifact[]) => void
let readArtifact: ReturnType<typeof vi.fn>
let transport: ConversationTransport
let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  readArtifact = vi.fn(async ({ version: n }: { version: number }) => ({
    ok: true,
    read: { version: n, content: `The words of version ${n}` },
  }))
  transport = {
    environment: { id: 'env-1' },
    capabilities: {},
    followArtifacts: (_: unknown, follower: { onArtifacts: typeof say }) => {
      say = follower.onArtifacts
      return () => undefined
    },
    readArtifact,
  } as unknown as ConversationTransport
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root.unmount()
    closeArtifact()
  })
  host.remove()
})

const saved = (n: number) =>
  ({
    kind: 'tool',
    id: `save-${n}`,
    turnId: `turn-${n}`,
    name: 'mcp__builddog__artifact_save',
    status: 'completed',
    input: { artifactId: 'plan', title: 'Launch plan', format: 'document' },
    output: JSON.stringify({ artifactId: 'plan', title: 'Launch plan', format: 'document', version: n, url: 'x' }),
  }) as unknown as TranscriptToolEntry

const inChat = (node: React.ReactNode) => (
  <ConversationTransportProvider value={transport}>
    <ArtifactOwnerContext.Provider value={owner}>
      <ConversationLinkProvider workspaceId="view-1" agentId="agent-1" viewKey="v" cwd="/repo" workspaceRoot="/repo">
        {node}
      </ConversationLinkProvider>
    </ArtifactOwnerContext.Provider>
  </ConversationTransportProvider>
)

const show = async (node: React.ReactNode) => {
  await act(async () => root.render(node))
}

test('the newest save shows what it looks like, and an older one only its line', async () => {
  await show(
    inChat(
      <>
        <ArtifactCard tool={saved(1)} fallback="step" />
        <ArtifactCard tool={saved(2)} fallback="step" />
      </>,
    ),
  )
  await act(async () => say([artifact()]))
  const cards = [...host.querySelectorAll('[data-artifact-card]')]
  expect(cards.map((card) => card.textContent)).toEqual([
    'Launch planVersion 1',
    'Launch planVersion 2The words of version 2',
  ])
  expect(readArtifact).toHaveBeenCalledTimes(1)
})

test('an artifact that its server no longer has goes back to an ordinary step', async () => {
  await show(inChat(<ArtifactCard tool={saved(1)} fallback="step" />))
  await act(async () => say([]))
  expect(host.textContent).toBe('step')
})

test('a card opens its version with the chat that owns it, wherever that chat runs', async () => {
  const seen: unknown[] = []
  function Seen() {
    seen.push(useOpenedArtifact())
    return null
  }
  await show(inChat(<ArtifactCard tool={saved(1)} fallback="step" />))
  await act(async () => say([artifact()]))
  await act(async () => host.querySelector('button')!.click())
  await show(<Seen />)
  expect(seen.at(-1)).toEqual({ owner, agentId: 'agent-1', artifactId: 'plan', version: 1, turnId: 'turn-1' })
})

const dialogText = () => document.querySelector('[data-artifact-open]')?.textContent ?? ''
const press = (label: string) =>
  act(async () => {
    const button = [...document.querySelectorAll<HTMLElement>('button, [role=radio], [role=menuitem]')].find(
      (each) => (each.getAttribute('aria-label') ?? each.textContent) === label,
    )
    if (!button) throw new Error(`No "${label}"`)
    button.click()
  })

async function openIt(opened: { version: number | null }) {
  const giveBack = lendToArtifacts({ transport, key, name: 'Plan the launch', cwd: '/repo', comments: null })
  await show(<ArtifactDialog opened={{ owner, agentId: 'agent-1', artifactId: 'plan', turnId: null, ...opened }} />)
  await act(async () => say([artifact()]))
  return giveBack
}

test('an open artifact has its chat beside it and says whose it is', async () => {
  const giveBack = await openIt({ version: null })
  expect(dialogText()).toContain('The words of version 2')
  expect(dialogText()).toContain('Made in Plan the launch.')
  const beside = document.querySelector('[data-artifact-chat]')!
  expect(beside.textContent).toContain('Plan the launch')
  expect(beside.querySelector('[data-testid=chat-beside]')?.textContent).toBe('agent-1')
  act(giveBack)
})

test('Before shows the version before, and the next version shows as it is saved', async () => {
  const giveBack = await openIt({ version: 2 })
  await press('Before')
  expect(dialogText()).toContain('The words of version 1')
  await press('After')
  await act(async () => say([artifact({ versions: [version(3), version(2), version(1)] })]))
  expect(dialogText()).toContain('The words of version 3')
  act(giveBack)
})

test('an older version that was opened stays put when a newer one is saved', async () => {
  const giveBack = await openIt({ version: 1 })
  await act(async () => say([artifact({ versions: [version(3), version(2), version(1)] })]))
  expect(dialogText()).toContain('The words of version 1')
  act(giveBack)
})

test('a version that could not be read says so and is asked for again', async () => {
  readArtifact.mockResolvedValueOnce({ ok: false, message: 'The machine went away.' })
  const giveBack = await openIt({ version: null })
  expect(dialogText()).toContain('The machine went away.')
  await press('Try again')
  expect(dialogText()).toContain('The words of version 2')
  act(giveBack)
})

test('the chat that an open artifact holds is not drawn twice, and another machine’s chat of the same id is', async () => {
  const held: boolean[] = []
  function Held() {
    held.splice(
      0,
      2,
      useHeldByArtifact(owner.chat, 'agent-1'),
      useHeldByArtifact({ environment: null, chatId: 'chat-1' }, 'agent-1'),
    )
    return null
  }
  await show(<Held />)
  expect(held).toEqual([false, false])
  act(() => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  expect(held).toEqual([true, false])
  act(closeArtifact)
  expect(held).toEqual([false, false])
})

test('a link to a sub-agent’s artifact shows the sub-agent beside it, and closing goes back to what was shown', () => {
  const was = [{ kind: 'chat', agentId: 'agent-7' }] as const
  putSubagentViews('view-1', 'agent-1', was)
  act(() =>
    openArtifact({ owner, agentId: 'agent-2', artifactId: 'plan', version: null, turnId: null }, [
      { kind: 'chat', agentId: 'agent-2' },
    ]),
  )
  expect(readSubagentViews('view-1', 'agent-1')).toEqual([{ kind: 'chat', agentId: 'agent-2' }])
  act(closeArtifact)
  expect(readSubagentViews('view-1', 'agent-1')).toEqual(was)
  putSubagentViews('view-1', 'agent-1', [])
})
