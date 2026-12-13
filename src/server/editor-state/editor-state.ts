import { randomUUID } from 'node:crypto'

import type { StudioEditorDiff, StudioEditorFile } from '../../../packages/studio-protocol/src/public'

// What each chat's editor shows: the files, or the diff, that its agent last
// opened with `editor.open` or `editor.open_diff`. The tools write it here and
// return at once. No client is asked. A client that has the chat open reads
// it (`editorState.read`) and draws it in its own editor, now or when the chat
// is opened later. The files it names are read and saved through the chat
// (`fileViews.read` and `fileViews.write`), as files that the chat showed.
//
// Only the latest opening is kept for each chat, in memory: a restart forgets
// it. The store keeps the most recent MAX_CHATS chats, oldest out.

const MAX_CHATS = 500

export type EditorShownRecord = { files: StudioEditorFile[]; diff: StudioEditorDiff | null }

export type EditorShownState = EditorShownRecord & { id: string }

export type EditorStates = ReturnType<typeof createEditorStates>

export function createEditorStates() {
  // A new prefix for each start, so an id from before a restart never matches one after it.
  const prefix = randomUUID().slice(0, 8)
  let seq = 0
  const states = new Map<string, EditorShownState>()

  /** Write what the chat's editor shows now, in place of what it showed. */
  function record(workspaceId: string, shown: EditorShownRecord): EditorShownState {
    const state = { ...shown, id: `${prefix}-${++seq}` }
    states.delete(workspaceId)
    states.set(workspaceId, state)
    while (states.size > MAX_CHATS) states.delete(states.keys().next().value!)
    return state
  }

  function read(workspaceId: string): EditorShownState | null {
    return states.get(workspaceId) ?? null
  }

  /** Whether the chat's editor shows this real path as a file. */
  function shows(workspaceId: string, path: string): boolean {
    return states.get(workspaceId)?.files.some((file) => file.path === path) ?? false
  }

  return { record, read, shows }
}
