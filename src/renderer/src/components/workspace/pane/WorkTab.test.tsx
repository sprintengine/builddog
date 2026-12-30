// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('../../projects/projectsModel', () => ({ useChatProject: () => ({ agentId: 'main' }) }))
vi.mock('./panel/ProjectDetails', () => ({ ProjectDetails: () => null }))

const { useSubagentFamilyShown } = await import('../../panels/agentChat/subagentFamilyStore')
const { WorkTab } = await import('./WorkTab')

/** Stands in for the project's chat, which reads its transcript for a family only while one is asked for. */
function Chat() {
  return <output>{useSubagentFamilyShown('w', 'main') ? 'reads' : 'rests'}</output>
}

let root: Root
let place: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  place = document.body.appendChild(document.createElement('div'))
  root = createRoot(place)
})
afterEach(() => {
  act(() => root.unmount())
  place.remove()
  vi.unstubAllGlobals()
})

test('the project’s chat is read for its family only while the Work tab is in view', () => {
  const draw = (active: boolean) =>
    act(() =>
      root.render(
        <>
          <Chat />
          <WorkTab workspaceId="w" active={active} />
        </>,
      ),
    )
  const chat = () => place.querySelector('output')!.textContent
  draw(false)
  expect(chat()).toBe('rests')
  draw(true)
  expect(chat()).toBe('reads')
  draw(false)
  expect(chat()).toBe('rests')
})
