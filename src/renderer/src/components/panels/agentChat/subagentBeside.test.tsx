// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ProjectAroundProvider, type WindowProject } from '../../projects/projectsModel'

// Where a chat's subagent is drawn: in the Work tab of a chat that has a right
// side, and in the chat's own tab where it has none, as a dog bot's page.

vi.mock('./subagentFamily', () => ({ NO_FAMILY: { children: [] }, SubagentFamilyScope: () => null }))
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
const {
  KEPT_THREADS,
  openSubagentView,
  readCoveringSubagentViews,
  readSubagentViews,
  resetSubagentViews,
  useOpenSubagent,
  needThreads,
} = await import('./subagentViewStack')
const { ChatLinkText } = await import('./ChatLinkText')
const { WorkTab } = await import('../../workspace/pane/WorkTab')
const { placeChatSide, resetChatSides } = await import('../../workspace/pane/chatSide')
const { HasSideContext } = await import('./workTabViews')
const { ArtifactOwnerContext } = await import('./artifacts/openArtifact')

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
  placeChatSide('w', {
    narrow: false,
    strips: true,
    behind: false,
    alone: false,
    ofProject: false,
    agentId: 'main',
  })
})
afterEach(() => {
  act(() => root.unmount())
  resetChatSides()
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

test('a workflow’s board takes a chat’s whole tab, with what is opened from it, and gives it back', () => {
  drawIn = inWorkTab
  draw()
  act(() => openSubagentView('w', 'main', { kind: 'workflow', ownerAgentId: 'main', taskId: 't' }))
  expect(mainShown()).toBe(false)
  expect(homeShown()).toBe(true)
  act(() => openSubagentView('w', 'main', { kind: 'chat', agentId: 'a' }, 1))
  expect(mainShown()).toBe(false)
  press('‹ Storefront')
  expect(mainShown()).toBe(true)
})

test('a subagent whose artifact is open is drawn out of sight, and is the same view once it is opened', () => {
  drawIn = inWorkTab
  draw(PROJECT)
  let letGo = () => undefined as void
  act(() => void (letGo = needThreads('w', 'main', ['a'])))
  const thread = threadView('Thread a')!
  expect(thread.className).toBe('hidden')
  expect(homeShown()).toBe(true)
  press('open a')
  expect(threadView('Thread a')).toBe(thread)
  expect(thread.dataset.workView).toBe('top')
  back()
  act(letGo)
  act(() => openSubagentView('w', 'main', { kind: 'chat', agentId: 'b' }))
  act(() => void (letGo = needThreads('w', 'main', ['c'])))
  expect(threadView('Thread b')?.dataset.workView).toBe('top')
  expect(threadView('Thread c')).toBeTruthy()
  act(letGo)
  expect(threadView('Thread c')).toBeUndefined()
})

test('an ordinary chat’s subagents open in its Work tab, and its chat keeps the middle', async () => {
  drawIn = inWorkTab
  draw()
  press('open a')
  expect(mainShown()).toBe(true)
  expect(homeShown()).toBe(false)
  expect(threadView('Thread a')?.dataset.workView).toBe('top')
  expect(place.querySelector('[data-subagent-beside]')).toBeNull()
  back()
  expect(homeShown()).toBe(true)
  await frames()
  expect(document.activeElement).toBe(work().querySelector('[data-work-home]'))
})

test('a thread stands in the Work tab before the window has read which chats are projects, and stays the same view', () => {
  drawIn = inWorkTab
  draw(null)
  press('open a')
  const thread = threadView('Thread a')!
  expect(mainShown()).toBe(true)
  draw(PROJECT)
  expect(mainShown()).toBe(true)
  expect(threadView('Thread a')).toBe(thread)
})

const PROJECT = { key: 'p', id: 'p', name: 'Storefront', agentId: 'main' } as WindowProject
const hasSide = (tab: ReactNode) => <HasSideContext.Provider value={true}>{tab}</HasSideContext.Provider>
const inWorkTab = (tab: ReactNode) => (
  <>
    {hasSide(tab)}
    <WorkTab workspaceId="w" active />
  </>
)
const work = () => place.querySelector<HTMLElement>('[data-work-tab]')!
const homeShown = () => work().querySelector('[data-work-home]')!.closest('.hidden') === null
const back = () => act(() => work().querySelector<HTMLElement>('[data-work-view="top"] [data-work-back]')!.click())
const frames = () => act(async () => void (await new Promise((done) => setTimeout(done, 40))))

test('a project’s threads open in its Work tab, one level at a time, and its chat keeps the middle', async () => {
  drawIn = inWorkTab
  draw(PROJECT)
  expect(homeShown()).toBe(true)
  press('open a')
  expect(mainShown()).toBe(true)
  expect(homeShown()).toBe(false)
  expect(place.querySelector('[data-subagent-beside]')).toBeNull()
  expect(readCoveringSubagentViews('w', 'main')).toEqual([])
  // Back and its name: the chat’s words are elsewhere.
  const header = work().querySelector('[data-subagent-header]')!
  expect(header.textContent).toBe('Thread a')
  await frames()
  // No message box is drawn here, so the way back has the keyboard.
  expect((document.activeElement as HTMLElement).dataset.workBack).toBe('')
  press('open deeper')
  expect(stack()).toEqual(['a', 'deeper'])
  back()
  expect(stack()).toEqual(['a'])
  back()
  expect(homeShown()).toBe(true)
  await frames()
  expect(document.activeElement).toBe(work().querySelector('[data-work-home]'))
})

test('a project’s workflow opens its board in the Work tab too', () => {
  drawIn = inWorkTab
  draw(PROJECT)
  act(() => openSubagentView('w', 'main', { kind: 'workflow', ownerAgentId: 'main', taskId: 't' }))
  expect(mainShown()).toBe(true)
  expect(work().textContent).toContain('board')
})

test('a thread keeps what it holds while the Work tab is closed', () => {
  drawIn = inWorkTab
  draw(PROJECT)
  press('open a')
  const thread = work().querySelector('[data-work-view]')!
  drawIn = (tab) => <>{hasSide(tab)}</>
  draw(PROJECT)
  expect(thread.isConnected).toBe(false)
  drawIn = inWorkTab
  draw(PROJECT)
  expect(work().contains(thread)).toBe(true)
})

const threadView = (name: string) =>
  [...work().querySelectorAll<HTMLElement>('[data-work-view]')].find((view) => view.textContent?.includes(name))

test('a thread that is left stays drawn out of sight, and is the same one in the same place when it is opened again', () => {
  drawIn = inWorkTab
  draw(PROJECT)
  press('open a')
  const a = threadView('Thread a')!
  back()
  expect(homeShown()).toBe(true)
  expect(a.isConnected).toBe(true)
  expect(a.className).toBe('hidden')
  press('open b')
  const b = threadView('Thread b')!
  // One that moved in the page would lose its place in its scroll.
  const moved = vi.spyOn(Node.prototype, 'insertBefore')
  back()
  press('open a')
  expect(threadView('Thread a')).toBe(a)
  expect(a.dataset.workView).toBe('top')
  back()
  press('open b')
  expect(threadView('Thread b')).toBe(b)
  expect(moved.mock.calls.filter(([node]) => node === a || node === b)).toEqual([])
})

test('the threads that were left are drawn anew once the Work tab was closed, which loses their place', () => {
  const withTab = (open: boolean) => {
    drawIn = open ? inWorkTab : (tab) => <>{hasSide(tab)}</>
    draw(PROJECT)
  }
  withTab(true)
  press('open a')
  const a = threadView('Thread a')!
  back()
  press('open b')
  const b = threadView('Thread b')!
  // Closed with one thread open and one kept: the open one holds what is written in it.
  withTab(false)
  withTab(true)
  expect(threadView('Thread a')).toBeUndefined()
  expect(threadView('Thread b')).toBe(b)
  back()
  expect(threadView('Thread b')).toBeUndefined()
  press('open a')
  expect(threadView('Thread a')).not.toBe(a)
  back()
  // One that is left while the tab is closed is not kept either.
  press('open b')
  const again = threadView('Thread b')!
  expect(again).not.toBe(b)
  withTab(false)
  press('open a')
  withTab(true)
  back()
  press('open b')
  expect(threadView('Thread b')).not.toBe(again)
})

test('a thread that is left stays drawn while the side is hidden or another tab is in front', () => {
  drawIn = inWorkTab
  draw(PROJECT)
  press('open a')
  const a = threadView('Thread a')!
  back()
  for (const active of [false, true]) {
    drawIn = (tab) => (
      <>
        {hasSide(tab)}
        <WorkTab workspaceId="w" active={active} />
      </>
    )
    draw(PROJECT)
  }
  press('open a')
  expect(threadView('Thread a')).toBe(a)
})

test('only the threads that were left last stay drawn, and none once the chat is no project’s', () => {
  drawIn = inWorkTab
  draw(PROJECT)
  const open = (agentId: string) => act(() => openSubagentView('w', 'main', { kind: 'chat', agentId }, 0))
  const ids = Array.from({ length: KEPT_THREADS + 1 }, (_, index) => `t${index}`)
  for (const id of ids) open(id)
  back()
  expect(work().querySelectorAll('[data-work-view]')).toHaveLength(KEPT_THREADS)
  expect(threadView('Thread t0')).toBeUndefined()
  expect(threadView(`Thread ${ids.at(-1)}`)).toBeDefined()
  draw({ ...PROJECT, agentId: 'the-project' })
  expect(place.textContent).not.toContain('Thread t')
})

test('a second agent in a project’s chat has its subagents beside it, and not in the project’s tab', () => {
  drawIn = inWorkTab
  draw({ ...PROJECT, agentId: 'the-project' })
  press('open a')
  expect(place.querySelector('[data-subagent-beside]')?.textContent).toContain('Thread a')
  expect(homeShown()).toBe(true)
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
