import { describe, expect, it } from 'vitest'

import { deriveChatActivity, studioToolName } from './chatActivity'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'

const user = (
  id: string,
  seq: number,
  extra: Partial<Extract<TranscriptEntry, { kind: 'user' }>> = {},
): TranscriptEntry => ({
  kind: 'user',
  id,
  seq,
  text: 'Fix the export dialog',
  ...extra,
})

const tool = (id: string, name: string, extra: Partial<TranscriptToolEntry> = {}): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 't1',
  name,
  status: 'done',
  ...extra,
})

describe('studioToolName', () => {
  it('reads every runtime spelling of a studio tool, and nothing else', () => {
    expect(studioToolName({ name: 'mcp__builddog__browser_open' })).toBe('browser_open')
    expect(studioToolName({ name: 'builddog.editor_open' })).toBe('editor_open')
    expect(studioToolName({ name: 'browser_open', serverName: 'builddog' })).toBe('browser_open')
    expect(studioToolName({ name: 'mcp__playwright__browser_navigate' })).toBeNull()
  })
})

describe('deriveChatActivity', () => {
  it('says nothing for a chat that touched nothing', () => {
    expect(deriveChatActivity([user('u1', 1)])).toEqual({ edits: { live: false, paths: [] }, images: [] })
  })

  it('lists the files that were edited in order, and the pictures newest first', () => {
    const activity = deriveChatActivity([
      user('u1', 1, {
        storedAttachments: [{ id: 'a1', mediaType: 'image/png', byteLength: 10, ref: 'c/a1.png', name: 'clipped.png' }],
      }),
      tool('e1', 'Edit', {
        toolKind: 'file_edit',
        input: { file_path: '/Users/dev/atlas/src/export/ExportDialog.tsx' },
      }),
      tool('s1', 'Task', { subagentLane: true, agent: { state: 'completed' } }),
      tool('b1', 'mcp__builddog__browser_open', { input: { url: 'localhost:5173/export' } }),
      tool('b2', 'mcp__builddog__browser_screenshot', {
        images: ['/tmp/shot-1.png'],
        summary: 'Footer at 1280×720',
      }),
      tool('e2', 'Write', {
        toolKind: 'file_write',
        input: { file_path: '/Users/dev/atlas/src/export/ExportFooter.tsx' },
      }),
    ])
    expect(activity.edits.paths).toEqual([
      '/Users/dev/atlas/src/export/ExportDialog.tsx',
      '/Users/dev/atlas/src/export/ExportFooter.tsx',
    ])
    // Newest first: the screenshot, then the person's picture.
    expect(activity.images.map((image) => [image.from, image.caption, image.turnSeq])).toEqual([
      ['browser', 'Footer at 1280×720', 1],
      ['you', 'clipped.png', 1],
    ])
  })

  it('reads the edits of a spawned agent, live while one runs', () => {
    const activity = deriveChatActivity([
      user('u1', 1),
      tool('s1', 'Task', {
        subagentLane: true,
        status: 'running',
        agent: { state: 'running' },
        children: [tool('e1', 'Edit', { toolKind: 'file_edit', status: 'running', input: { file_path: 'src/a.ts' } })],
      }),
    ])
    expect(activity.edits).toEqual({ live: true, paths: ['src/a.ts'] })
  })

  it('keeps the pictures of another server’s browser tools, as the agent’s own', () => {
    const activity = deriveChatActivity([
      user('u1', 2),
      tool('p1', 'mcp__playwright__browser_take_screenshot', { images: ['/tmp/p.png'] }),
    ])
    expect(activity.images[0]).toMatchObject({ from: 'agent', caption: 'p.png', turnSeq: 2 })
  })

  it('draws a live attachment rather than the stored copy of the same picture', () => {
    const attachment = { id: 'a1', mediaType: 'image/png', dataBase64: 'AAAA', byteLength: 3 }
    const activity = deriveChatActivity([
      user('u1', 1, {
        attachments: [attachment],
        storedAttachments: [{ id: 'a1', mediaType: 'image/png', byteLength: 3, ref: 'c/a1.png' }],
      }),
    ])
    expect(activity.images).toHaveLength(1)
    expect(activity.images[0]!.source).toEqual({ kind: 'attachment', attachment })
  })
})
