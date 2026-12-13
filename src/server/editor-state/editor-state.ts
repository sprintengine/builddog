import { randomUUID } from 'node:crypto'

import type { StudioEditorDiff, StudioEditorFile } from '../../../packages/studio-protocol/src/public'

// What each chat's editor shows: the files, or the diff, that its agent last
// opened with `editor.open` or `editor.open_diff`. The tools write it here and
// return at once. No client is asked. A client that has the chat open reads
// it (`editorState.read`) and draws it in its own editor, now or when the chat
// is opened later. The files it names are read and saved through the chat
// (`fileViews.read` and `fileViews.write`), as files that the chat showed.
//
// `read` answers with the latest opening only. `shows`, which lets a file be
// read and saved, answers for every file that the chat's editor has shown
// since the server started, so that a tab which is still open in a client can
// still be saved after the agent opens another file or a diff. Each chat
// remembers its most recent MAX_PATHS paths, oldest out. All of it is kept in
// memory, so a restart forgets it. The store keeps the most recent MAX_CHATS
// chats, oldest out, and a chat's remembered paths go with it.

const MAX_CHATS = 500
const MAX_PATHS = 200

export type EditorShownRecord = { files: StudioEditorFile[]; diff: StudioEditorDiff | null }

export type EditorShownState = EditorShownRecord & { id: string }

export type EditorStates = ReturnType<typeof createEditorStates>

export function createEditorStates() {
  // A new prefix for each start, so an id from before a restart never matches one after it.
  const prefix = randomUUID().slice(0, 8)
  let seq = 0
  const states = new Map<string, { state: EditorShownState; paths: Set<string> }>()

  /** Write what the chat's editor shows now, in place of what it showed. */
  function record(workspaceId: string, shown: EditorShownRecord): EditorShownState {
    const state = { ...shown, id: `${prefix}-${++seq}` }
    const paths = states.get(workspaceId)?.paths ?? new Set<string>()
    for (const file of shown.files) {
      // Deleted first, so that a path that is shown again counts as the most recent.
      paths.delete(file.path)
      paths.add(file.path)
    }
    while (paths.size > MAX_PATHS) paths.delete(paths.values().next().value!)
    states.delete(workspaceId)
    states.set(workspaceId, { state, paths })
    while (states.size > MAX_CHATS) states.delete(states.keys().next().value!)
    return state
  }

  function read(workspaceId: string): EditorShownState | null {
    return states.get(workspaceId)?.state ?? null
  }

  /** Whether the chat's editor has shown this real path as a file since the server started. */
  function shows(workspaceId: string, path: string): boolean {
    return states.get(workspaceId)?.paths.has(path) ?? false
  }

  return { record, read, shows }
}
