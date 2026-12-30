// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { projectsApi } from '../../studio/projects'
import { keepProjectPicture, squarePicture } from './projectPicture'
import { windowProjectOf } from './projects.double'
import type { WindowProject } from './projectsModel'
import { ProjectMark, ProjectTile } from './ProjectTile'

// A project's picture as a tile draws it: read once from the machine that keeps
// the project, and the glyph on its colour whenever there is none to draw.

vi.mock('../../studio/projects', () => ({ projectsApi: { picture: vi.fn() } }))

const PICTURE = 'data:image/png;base64,AAAA'
const paired = (patch: Partial<WindowProject> = {}) =>
  windowProjectOf({ route: 'tailnet:c1', environmentId: 'env-mini', machineName: 'mac-mini', ...patch })

let root: Root
let host: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const draw = (...projects: WindowProject[]) =>
  act(async () =>
    root.render(
      <>
        {projects.map((project, index) => (
          <ProjectMark key={index} project={project} size={20} />
        ))}
      </>,
    ),
  )
const pictures = () => [...host.querySelectorAll('img')].map((image) => image.getAttribute('src'))

test("a paired machine's project shows its picture, read once from that machine for every tile", async () => {
  vi.mocked(projectsApi.picture).mockResolvedValue(PICTURE)
  const project = paired({ id: 'once', picture: 'mark-1' })
  await draw(project, project)
  expect(pictures()).toEqual([PICTURE, PICTURE])
  expect(projectsApi.picture).toHaveBeenCalledOnce()
  expect(projectsApi.picture).toHaveBeenCalledWith({ route: 'tailnet:c1', name: 'mac-mini' }, 'once', 'mark-1')
  // The same names on another machine are another project, and another picture is read again.
  await draw(windowProjectOf({ id: 'once', picture: 'mark-1' }), { ...project, picture: 'mark-2' })
  expect(projectsApi.picture).toHaveBeenCalledTimes(3)
})

test('the glyph is drawn while there is no picture, and when it is not one', async () => {
  vi.mocked(projectsApi.picture).mockRejectedValue(new Error('No such picture.'))
  await draw(paired({ id: 'plain' }))
  expect(projectsApi.picture).not.toHaveBeenCalled()
  await draw(paired({ id: 'unread', picture: 'mark' }))
  expect(projectsApi.picture).toHaveBeenCalledOnce()
  expect([pictures(), host.querySelectorAll('svg').length]).toEqual([[], 1])

  await act(async () => root.render(<ProjectTile glyph="cube" hue={20} picture={PICTURE} size={20} />))
  expect(host.querySelector('svg')).toBeNull()
  act(() => void host.querySelector('img')!.dispatchEvent(new Event('error')))
  expect([pictures(), host.querySelectorAll('svg').length]).toEqual([[], 1])
})

test('a machine that is away is asked once it is back', async () => {
  vi.mocked(projectsApi.picture).mockResolvedValue(PICTURE)
  const project = paired({ id: 'away', picture: 'mark' })
  await draw({ ...project, away: true } as WindowProject)
  expect([pictures(), vi.mocked(projectsApi.picture).mock.calls.length]).toEqual([[], 0])
  await draw(project)
  expect(pictures()).toEqual([PICTURE])
})

test('a picture that this window sent is not read back', async () => {
  const project = paired({ id: 'sent', picture: 'mark' })
  keepProjectPicture(project, PICTURE)
  await draw(project)
  expect(pictures()).toEqual([PICTURE])
  expect(projectsApi.picture).not.toHaveBeenCalled()
})

test('a file of a size that no window should draw is refused before it is drawn', async () => {
  const head = new Uint8Array(33)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(head.buffer).setUint32(16, 60_000)
  new DataView(head.buffer).setUint32(20, 60_000)
  const drawn = vi.fn()
  vi.stubGlobal('Image', drawn)
  await expect(squarePicture(new Blob([head]))).rejects.toThrow()
  expect(drawn).not.toHaveBeenCalled()
})
