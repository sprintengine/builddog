import type {
  StudioFileViewsMethod,
  StudioFileViewsMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import type { FileViews } from '../file-views/file-views'
import type { EditorStates } from '../editor-state/editor-state'
import { readEditorDiff } from '../editor-state/editor-diff'
import { copy } from '../../shared/copy'

// The router's answers to `file-views`: a file a chat's agent showed
// (`file.view`), read and saved for the person through that chat
// (server/file-views/file-views.ts holds who may save what). A save is
// carried out once per command id, so a retry after a dropped connection is
// answered with the first save's answer and does not save twice. What a
// chat's editor shows (`editorState.read`) is answered here too, since its
// files are read and saved by the same two methods.

type Asking = { grant: StudioGrant }

export type StudioFileViewsHandlers<A extends Asking = Asking> = {
  readonly [M in StudioFileViewsMethod]: StudioHandlerOf<StudioFileViewsMethodMap[M], A>
}

type Refusal = { ok: false; error: { code: 'not_found' | 'too_large' | 'unavailable'; message: string } }

export type StudioFileViewsHandlerOptions<A extends Asking = Asking> = {
  /** The views; without them both methods are answered `unavailable`. */
  views?: Pick<FileViews, 'read' | 'write'>
  /** What each chat's editor shows; without it `editorState.read` is answered `unavailable`. */
  editorStates?: Pick<EditorStates, 'read'>
  /** Whether the asking client sent the chat's latest message: the one that brings what it shows to the front. */
  sentLatest?(key: { workspaceId: string; agentId: string }, asking: A): boolean
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R>(
    method: StudioFileViewsMethod,
    asking: A,
    commandId: string,
    work: () => Promise<{ ok: true; result: R } | Refusal>,
  ): Promise<{ ok: true; result: R } | Refusal>
}

const unserved = (method: StudioFileViewsMethod): Refusal => ({
  ok: false,
  error: { code: 'unavailable', message: copy.server.rpc.studioFileViews.thisBuildDogDoesNotServe(method) },
})

export function createStudioFileViewsHandlers<A extends Asking>(
  options: StudioFileViewsHandlerOptions<A>,
): StudioFileViewsHandlers<A> {
  const { views, editorStates } = options
  return {
    'editorState.diff': async ({ key, path }) => {
      const notFound = {
        ok: false as const,
        error: { code: 'not_found' as const, message: copy.server.rpc.studioFileViews.theChatSEditorShowsNo },
      }
      const diff = editorStates?.read(key.workspaceId)?.diff
      if (!diff) return notFound
      const read = await readEditorDiff(diff, path)
      return read ? { ok: true, result: read } : notFound
    },
    'editorState.read': ({ key }, asking) => {
      if (!editorStates)
        return {
          ok: false,
          error: {
            code: 'unavailable',
            message: copy.server.rpc.studioFileViews.thisBuildDogDoesNotServe('editorState.read'),
          },
        }
      const state = editorStates.read(key.workspaceId)
      if (!state) return { ok: true, result: { shown: null } }
      const front = options.sentLatest?.({ workspaceId: key.workspaceId, agentId: key.agentId }, asking) ?? false
      return { ok: true, result: { shown: { id: state.id, front, files: state.files, diff: state.diff } } }
    },
    'fileViews.read': async ({ key, path }) => {
      if (!views) return unserved('fileViews.read')
      const read = await views.read({ workspaceId: key.workspaceId, agentId: key.agentId }, path)
      return read.ok
        ? { ok: true, result: read.read }
        : { ok: false, error: { code: read.code, message: read.message } }
    },
    'fileViews.write': ({ key, path, text, ifMatch, commandId }, asking) => {
      if (!views) return unserved('fileViews.write')
      return options.kept('fileViews.write', asking, commandId, async () => {
        const written = await views.write({ workspaceId: key.workspaceId, agentId: key.agentId }, path, text, ifMatch)
        return written.ok
          ? { ok: true, result: written.written }
          : { ok: false, error: { code: written.code, message: written.message } }
      })
    },
  }
}
