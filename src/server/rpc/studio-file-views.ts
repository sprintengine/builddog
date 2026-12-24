import type { StudioConversationKey, StudioFileViewsMethodMap } from '../../../packages/studio-protocol/src/public'
import type { FileViews } from '../file-views/file-views'
import type { EditorStates } from '../editor-state/editor-state'
import { readEditorDiff } from '../editor-state/editor-diff'
import { copy } from '../../shared/copy'
import {
  familyOf,
  ok,
  refuse,
  refused,
  serve,
  type FamilyHandlers,
  type KeepAnswer,
  type StudioAsking,
} from './studio-rpc-answers'

// The router's answers to `file-views`: a file a chat's agent showed
// (`file.view`), read and saved for the person through that chat
// (server/file-views/file-views.ts holds who may save what). A save is
// carried out once per command id, so a retry after a dropped connection is
// answered with the first save's answer and does not save twice. What a
// chat's editor shows (`editorState.read`) is answered here too, since its
// files are read and saved by the same two methods.

export function createStudioFileViewsHandlers(options: {
  /** The views; without them both methods are answered `unavailable`. */
  views?: Pick<FileViews, 'read' | 'write'>
  /** What each chat's editor shows; without it `editorState.read` is answered `unavailable`. */
  editorStates?: Pick<EditorStates, 'read'>
  /** Whether the asking client sent the chat's latest message: the one that brings what it shows to the front. */
  sentLatest(chat: { workspaceId: string; agentId: string }, asking: StudioAsking): boolean
  kept: KeepAnswer
}): FamilyHandlers<StudioFileViewsMethodMap> {
  const { ask, change } = familyOf(() => options.views, options.kept)
  const chatOf = ({ workspaceId, agentId }: StudioConversationKey) => ({ workspaceId, agentId })
  return {
    'editorState.diff': async ({ key, path }) => {
      const diff = options.editorStates?.read(key.workspaceId)?.diff
      const read = diff && (await readEditorDiff(diff, path))
      return read ? ok(read) : refuse('not_found', copy.server.rpc.studioFileViews.theChatSEditorShowsNo)
    },
    'editorState.read': ({ key }, asking) =>
      serve('editorState.read', options.editorStates, (editors) => {
        const state = editors.read(key.workspaceId)
        if (!state) return { shown: null }
        const { id, files, diff } = state
        return { shown: { id, front: options.sentLatest(chatOf(key), asking), files, diff } }
      }),
    'fileViews.read': ({ key, path }) =>
      ask('fileViews.read', async (views) => {
        const done = await views.read(chatOf(key), path)
        return done.ok ? ok(done.read) : refused(done)
      }),
    'fileViews.write': ({ key, path, text, ifMatch, commandId }, asking) =>
      change('fileViews.write', asking, commandId, async (views) => {
        const done = await views.write(chatOf(key), path, text, ifMatch)
        return done.ok ? ok(done.written) : refused(done)
      }),
  }
}
