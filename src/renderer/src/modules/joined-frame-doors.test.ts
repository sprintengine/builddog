import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import type { ExtensionDoorNav } from '../../../../packages/extension-sdk/src/door-nav'
import { attachDoorNavFrame, getDoorNav, pressDoorNavCreate, pressDoorNavRow, resetDoorNavs } from './door-nav'
import { setDoorServers, doorServersKey } from './door-servers'
import {
  followJoinedFrame,
  joinedFrameChosen,
  joinedFrameNavId,
  joinedFrameShown,
  resetJoinedFrameDoors,
  setJoinedFrameDoors,
} from './joined-frame-doors'

// The window's side of a frame door that it joins from several servers: it
// follows each server's list as that server's worker set it, keeps the joined
// list in its store of door lists, and hands what the person does with the
// list to the page of the row's own server. Each server here is a fake Studio
// that holds the door's subscription, so a test sets a worker's list there.

type Heard = (payload: { nav: ExtensionDoorNav | null }) => void
const lists = new Map<string, Heard>()

function fakeStudio(route: string) {
  return {
    subscribe: (_topic: string, params: { moduleId: string; doorId: string }, listener: { onPayload: Heard }) => {
      lists.set(`${route} ${params.moduleId} ${params.doorId}`, listener.onPayload)
      return () => lists.delete(`${route} ${params.moduleId} ${params.doorId}`)
    },
  }
}

vi.mock('../studio/windowStudioClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../studio/windowStudioClient')>()),
  windowStudioClient: () => Promise.resolve(fakeStudio('local')),
}))
vi.mock('../studio/environmentStudio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../studio/environmentStudio')>()),
  holdEnvironmentStudio: (target: { route: string }) => ({
    client: Promise.resolve(fakeStudio(target.route)),
    onState: () => () => undefined,
    release: () => undefined,
  }),
}))

afterEach(() => {
  resetJoinedFrameDoors()
  setDoorServers(new Map())
  resetDoorNavs()
  lists.clear()
})

const CANVAS = 'local.canvas'
const SURFACE = `${CANVAS}:boards`
const AIR = 'tailnet:pair-air'

const boards = (...ids: string[]): ExtensionDoorNav => ({
  items: ids.map((id) => ({ id, label: id.toUpperCase() })),
  create: { label: 'New board' },
})

/** The door joined from the window's own server and a paired desktop, each with a board `b1`. */
async function joinedDoor() {
  setDoorServers(
    new Map([
      [
        doorServersKey(CANVAS, 'boards'),
        [{ route: AIR, name: 'dev-macbook-air', door: { id: 'boards', title: 'Canvas', entry: 'ui.js' } }],
      ],
    ]),
  )
  setJoinedFrameDoors([{ surfaceId: SURFACE, extensionId: CANVAS, doorId: 'boards', own: true }])
  await vi.waitFor(() => assert.equal(lists.size, 2))
  lists.get(`local ${CANVAS} boards`)!({ nav: boards('b1', 'b2') })
  lists.get(`${AIR} ${CANVAS} boards`)!({ nav: boards('b1') })
}

/** What each server's page hears from the list, by route. */
function pages() {
  const heard: Array<[string, string, unknown]> = []
  for (const route of ['local', AIR])
    attachDoorNavFrame(joinedFrameNavId(SURFACE, route), (event, payload) => heard.push([route, event, payload]))
  return heard
}

const rowOf = (label: string, section: string): string => {
  const row = getDoorNav(SURFACE).nav!.items.find((item) => item.label === label && item.section === section)
  assert.ok(row, `${label} under ${section}`)
  return row.id
}

test("the window keeps one list of both servers' boards, each under its machine", async () => {
  await joinedDoor()
  const nav = getDoorNav(SURFACE).nav!
  assert.deepEqual(
    nav.items.map((item) => [item.label, item.section]),
    [
      ['B1', 'This computer'],
      ['B2', 'This computer'],
      ['B1', 'dev-macbook-air'],
    ],
  )
  assert.deepEqual(nav.create, { label: 'New board' })
})

test("a row pressed in the sidebar reaches its own server's page, and New board the window's own", async () => {
  await joinedDoor()
  const heard = pages()
  pressDoorNavRow(SURFACE, rowOf('B1', 'dev-macbook-air'))
  pressDoorNavRow(SURFACE, rowOf('B2', 'This computer'))
  pressDoorNavCreate(SURFACE)
  assert.deepEqual(heard, [
    [AIR, 'nav.select', { id: 'b1' }],
    ['local', 'nav.select', { id: 'b2' }],
    ['local', 'nav.create', {}],
  ])
})

test('the window follows the row that a page says it shows, and draws that server’s page', async () => {
  await joinedDoor()
  assert.equal(joinedFrameShown(SURFACE)?.route, 'local')
  pressDoorNavRow(SURFACE, rowOf('B1', 'dev-macbook-air'))
  assert.equal(joinedFrameShown(SURFACE)?.route, AIR)
  // That machine's page made a board, which its worker lists, and showed it.
  lists.get(`${AIR} ${CANVAS} boards`)!({ nav: boards('b1', 'b3') })
  followJoinedFrame(SURFACE, AIR, 'b3')
  assert.equal(getDoorNav(SURFACE).nav!.selected, rowOf('B3', 'dev-macbook-air'))
})

test('a page of the chosen row’s server that is drawn again is told that row first', async () => {
  await joinedDoor()
  const local = joinedFrameNavId(SURFACE, 'local')
  const detach = attachDoorNavFrame(local, () => undefined)
  pressDoorNavRow(SURFACE, rowOf('B2', 'This computer'))
  // The person went back to the chats, and opened the door again: its page is drawn anew.
  detach()
  const heard: Array<[string, unknown]> = []
  const drawn = attachDoorNavFrame(
    local,
    (event, payload) => heard.push([event, payload]),
    joinedFrameChosen(SURFACE, 'local'),
  )
  assert.deepEqual(heard, [['nav.select', { id: 'b2' }]])
  assert.equal(getDoorNav(SURFACE).nav!.selected, rowOf('B2', 'This computer'))
  // A row pressed before the page is drawn again is told instead, once.
  drawn()
  const again: Array<[string, unknown]> = []
  pressDoorNavRow(SURFACE, rowOf('B1', 'This computer'))
  attachDoorNavFrame(local, (event, payload) => again.push([event, payload]), joinedFrameChosen(SURFACE, 'local'))
  assert.deepEqual(again, [['nav.select', { id: 'b1' }]])
})

test('an extension removed on one machine takes its rows with it, and one whose machine is away keeps them', async () => {
  await joinedDoor()
  const labels = () => getDoorNav(SURFACE).nav!.items.map((item) => [item.label, item.away === true])
  setDoorServers(new Map())
  assert.deepEqual(labels(), [
    ['B1', false],
    ['B2', false],
    ['B1', true],
  ])
  setDoorServers(new Map(), new Map([[doorServersKey(CANVAS, 'boards'), [AIR]]]))
  assert.deepEqual(labels(), [
    ['B1', false],
    ['B2', false],
  ])
})
