import { describe, expect, it, vi } from 'vitest'

const localWrite = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock('../studio/files', () => ({ filesApi: { writefile: localWrite } }))

import { editorFilesApi, moveServerDocument, registerServerDocument } from './serverDocuments'

describe('serverDocuments', () => {
  it('saves a moved tab to the chat server, never to the same path on this computer', async () => {
    const write = vi.fn(async () => ({ ok: true as const, hash: 'h2' }))
    registerServerDocument('chat-a', '/Users/dev/app/a.ts', {
      read: async () => ({ text: 'old', hash: 'h1' }),
      write,
    })

    moveServerDocument('chat-a', 'chat-b', '/Users/dev/app/a.ts')
    await editorFilesApi('chat-b').writefile('/Users/dev/app/a.ts', 'new')

    expect(write).toHaveBeenCalledWith('new', 'h1')
    expect(localWrite).not.toHaveBeenCalled()
  })
})
