// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { FolderBrowserListing } from '../../../shared/web-client'
import { FolderBrowserDialog } from './FolderBrowserDialog'

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

const listed = (path: string, parent: string | null = '/home/dev') =>
  ({ ok: true, path, parent, entries: [], truncated: false }) as unknown as FolderBrowserListing
const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Folder path"]')!
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((each) => each.textContent?.trim() === label)!
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })

test('a path typed while the first folder loads is kept, and the button opens it before choosing it', async () => {
  const answers: Array<(listing: FolderBrowserListing) => void> = []
  const browse = vi.fn(() => new Promise<FolderBrowserListing>((resolve) => answers.push(resolve)))
  const onDone = vi.fn()
  await act(async () => root.render(<FolderBrowserDialog browse={browse} onDone={onDone} />))
  expect(document.body.textContent).toContain('Loading folders…')
  await type('/srv/work')
  await act(async () => answers[0]!(listed('/home/dev')))
  expect(field().value).toBe('/srv/work')

  await act(async () => button('Choose this folder').click())
  expect(onDone).not.toHaveBeenCalled()
  expect(browse).toHaveBeenLastCalledWith({ path: '/srv/work', showHidden: false })
  await act(async () => answers[1]!(listed('/srv/work', '/srv')))
  expect(onDone).toHaveBeenCalledWith('/srv/work')
})

test('the way up names the folder, and a folder that did not open can be tried again', async () => {
  const browse = vi
    .fn<() => Promise<FolderBrowserListing>>()
    .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:80'))
    .mockResolvedValue(listed('/srv/work', '/srv'))
  await act(async () => root.render(<FolderBrowserDialog browse={browse} onDone={() => {}} />))
  expect(document.body.textContent).not.toContain('ECONNREFUSED')
  await act(async () => button('Try again').click())
  expect(button('Up to srv')).toBeTruthy()
  expect(button('Try again')).toBeUndefined()
})
