// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ProjectAroundProvider, type WindowProject } from '../../projects/projectsModel'

// Where a chat's tab draws a subagent: at the chat's right with room for both,
// over the chat without it.

vi.mock('./subagentFamily', () => ({ NO_FAMILY: {}, SubagentFamilyScope: () => null }))
vi.mock('./LaneChatView', () => ({ LaneChatView: () => <p>lane</p> }))
vi.mock('./workflowBoard', () => ({ WorkflowBoardView: () => <p>board</p> }))
vi.mock('../../../studio/environmentStudio', async (original) => ({
  ...(await original<object>()),
  chatSourcesAvailable: () => true,
}))
vi.mock('../../workspace/otherMachines/environmentChatsNow', async (original) => ({
  ...(await original<object>()),
  environmentChatSourceViews: () => [
    { route: 'there', environmentId: 'env-there', machineName: 'mac-mini', entry: { browse: null, conversations: [] } },
  ],
}))

const { SubagentChatHost, SubagentViewHeader } = await import('./SubagentChatHost')
const { openSubagentView, readCoveringSubagentViews, readSubagentViews, resetSubagentViews, useOpenSubagent } =
  await import('./subagentViewStack')
const { ChatLinkText } = await import('./ChatLinkText')
const { ArtifactOwnerContext, InArtifactContext } = await import('./artifacts/openArtifact')

let width = 1200
/** What the tab is drawn inside, where a test needs more than the tab. */
let drawIn = (tab: ReactNode) => tab
let root: Root
let place: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 800))
  place = document.body.appendChild(document.createElement('div'))
  root = createRoot(place)
})
afterEach(() => {
  act(() => root.unmount())
  place.remove()
  resetSubagentViews()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  width = 1200
  drawIn = (tab) => tab
})

function Opener({ to }: { to: string }) {
  const open = useOpenSubagent()
  return <button onClick={() => open?.({ kind: 'chat', agentId: to })}>{`open ${to}`}</button>
}

function draw(project: WindowProject | null = null, inChat: ReactNode = null): void {
  const tab: ReactNode = (
    <ProjectAroundProvider value={project}>
      <SubagentChatHost
        workspaceId="w"
        rootAgentId="main"
        rootName="Storefront"
        renderChat={({ agentId, crumbs, onCrumb }) => (
          <>
            <SubagentViewHeader crumbs={crumbs} name={`Thread ${agentId}`} onCrumb={onCrumb} />
            <Opener to="deeper" />
          </>
        )}
      >
        <p data-main="">the chat</p>
        <Opener to="a" />
        <Opener to="b" />
        {inChat}
      </SubagentChatHost>
    </ProjectAroundProvider>
  )
  act(() => root.render(drawIn(tab)))
}
const press = (name: string) =>
  act(() => [...place.querySelectorAll('button')].find((button) => button.textContent === name)!.click())
const mainShown = () => place.querySelector('[data-main]')!.closest('.hidden') === null
const stack = () => readSubagentViews('w', 'main').map((view) => (view.kind === 'chat' ? view.agentId : view.kind))

test('with room a subagent stands at the chat’s right, and the chat stays in the middle', () => {
  draw()
  press('open a')
  expect(mainShown()).toBe(true)
  expect(place.querySelector('[data-subagent-beside]')?.textContent).toContain('Thread a')
  expect(readCoveringSubagentViews('w', 'main')).toEqual([])
  // It has no way back to a chat that is in view, and a way to close it.
  expect(place.textContent).not.toContain('‹ Storefront')
  press('open b')
  expect(stack()).toEqual(['b'])
  press('open deeper')
  expect(stack()).toEqual(['b', 'deeper'])
  act(() => place.querySelector<HTMLButtonElement>('button[aria-label="Close Thread deeper"]')!.click())
  expect(stack()).toEqual([])
})

test('without room it covers the chat until the way back is pressed', () => {
  width = 600
  draw()
  press('open a')
  expect(mainShown()).toBe(false)
  expect(place.querySelector('[data-subagent-beside]')).toBeNull()
  expect(place.querySelector('button[aria-label="Close Thread a"]')).toBeNull()
  press('‹ Storefront')
  expect(mainShown()).toBe(true)
  expect(stack()).toEqual([])
})

test('beside an open artifact it covers the chat however wide that is, so the dialog’s close is the only one', () => {
  drawIn = (tab) => <InArtifactContext.Provider value={true}>{tab}</InArtifactContext.Provider>
  draw()
  press('open a')
  expect(mainShown()).toBe(false)
  expect(place.querySelector('button[aria-label^="Close"]')).toBeNull()
  press('‹ Storefront')
  expect(stack()).toEqual([])
})

test('a workflow’s board takes a chat’s whole tab, and a project’s chat keeps the middle', () => {
  draw()
  act(() => openSubagentView('w', 'main', { kind: 'workflow', ownerAgentId: 'main', taskId: 't' }))
  expect(mainShown()).toBe(false)
  draw({ key: 'p', id: 'p', name: 'Storefront' } as WindowProject)
  expect(mainShown()).toBe(true)
  expect(place.querySelector('[data-subagent-beside]')?.textContent).toBe('board')
})

test('a link to a subagent of the chat it stands in, on another machine, opens it beside the chat', () => {
  draw(
    null,
    <ArtifactOwnerContext.Provider
      value={{
        workspaceId: 'w',
        rootAgentId: 'main',
        chat: { chatId: 'w', environment: { route: 'there', name: 'mac-mini' } },
      }}
    >
      <ChatLinkText
        link={{
          kind: 'chat',
          environmentId: 'env-there',
          chatId: 'w',
          agentId: 'a',
          under: ['main'],
        }}
      >
        Fix the tax
      </ChatLinkText>
    </ArtifactOwnerContext.Provider>,
  )
  press('Fix the tax')
  expect(stack()).toEqual(['a'])
  expect(mainShown()).toBe(true)
})
