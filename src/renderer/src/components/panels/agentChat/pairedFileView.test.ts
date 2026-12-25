// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'

import { STUDIO_FILE_VIEWS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/handshake'
import { PAIRED_STUDIO_CAPABILITIES, fakePairedStudios } from '../../../studio/environmentStudio.double'
import { createPairedChatTransport } from './pairedChat'
import { createStudioConversationParts } from './studioChat'

// A file that a paired machine's chat showed is read and saved on that
// machine, named by the chat's own ids there. Without these two calls the
// card fell back to the tool's plain row on the viewing desktop.

const key = { connectionId: 'c1', workspaceId: 'rw1', agentId: 'agent-there' }
const viewKey = { workspaceRoot: '/Users/dev/app', workspaceId: 'here', agentId: 'here-agent' }

test('a paired chat reads and saves a shown file on the machine that holds it', async () => {
  const api = {}
  ;(window as unknown as { api: unknown }).api = api
  const studio = fakePairedStudios(
    api,
    {
      'fileViews.read': () => ({ text: 'A=1\n', hash: 'h1', mtimeMs: 1 }),
      'fileViews.write': () => ({ ok: true, hash: 'h2', mtimeMs: 2 }),
    },
    { capabilities: [...PAIRED_STUDIO_CAPABILITIES, STUDIO_FILE_VIEWS_CAPABILITY] },
  )
  const transport = createPairedChatTransport({ key, machineName: 'mac-mini' })
  expect(transport.readFileView).toBeDefined()
  expect(transport.writeFileView).toBeDefined()

  const read = await transport.readFileView!({ key: viewKey, path: '/Users/dev/app/.env.local' })
  expect(read).toEqual({ ok: true, text: 'A=1\n', hash: 'h1', mtimeMs: 1 })
  const written = await transport.writeFileView!({
    key: viewKey,
    path: '/Users/dev/app/.env.local',
    text: 'A=2\n',
    ifMatch: 'h1',
  })
  expect(written).toEqual({ ok: true, hash: 'h2', mtimeMs: 2 })

  const asked = studio.calls.filter((call) => call.method.startsWith('fileViews.'))
  expect(asked.map((call) => call.method)).toEqual(['fileViews.read', 'fileViews.write'])
  for (const call of asked)
    expect((call.params as { key: unknown }).key).toEqual({ workspaceId: 'rw1', agentId: 'agent-there' })
})

test('the paired transport offers every call of the shared parts, so a new one is not left out', () => {
  ;(window as unknown as { api: unknown }).api = {}
  fakePairedStudios({})
  const paired = createPairedChatTransport({ key, machineName: 'mac-mini' })
  const parts = createStudioConversationParts(() => Promise.reject(new Error('unused')))
  // A paired chat's session is woken by a keyed send there and never started
  // from here, so `startSession` is the one part it leaves out on purpose.
  const missing = Object.keys(parts).filter((name) => !(name in paired) && name !== 'startSession')
  expect(missing).toEqual([])
})

test('a message whose file cannot be read gives back the picture that went up for it', async () => {
  const api = { readAttachedFile: async () => ({ ok: false, message: 'notes.txt is gone.' }) }
  ;(window as unknown as { api: unknown }).api = api
  const studio = fakePairedStudios(api, {
    'uploads.begin': () => ({ uploadId: 'up-1', chunkBytes: 512 * 1024 }),
    'uploads.append': () => ({ received: 8 }),
    'uploads.discard': () => ({ discarded: 1 }),
  })
  const transport = createPairedChatTransport({ key, machineName: 'mac-mini' })
  const sent = await transport.send({
    sessionId: 'there',
    message: 'Look at these',
    attachments: [{ id: 'p1', mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=', byteLength: 8 }],
    files: [{ path: '/Users/dev/notes.txt' }],
  })
  expect(sent).toEqual({ ok: false, message: 'notes.txt is gone.' })
  // Given back behind the answer, which does not wait for it.
  await vi.waitFor(() =>
    expect(studio.calls.find((call) => call.method === 'uploads.discard')?.params).toEqual({ uploadIds: ['up-1'] }),
  )
})
