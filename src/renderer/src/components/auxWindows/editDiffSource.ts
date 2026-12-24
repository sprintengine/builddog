import { useEffect, useMemo, useState } from 'react'

import type { ConversationToolDetail } from '../../../../shared/conversation-runtime'
import { deriveEditHunks, editPreviewSources } from '../../../../shared/conversation/editHunks'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { environmentRefusal, withEnvironmentStudio } from '../../studio/environmentStudio'
import { conversationTransportOfKey } from '../panels/agentChat/environmentChat'
import type { DiffSource } from './diffSource'
import { parseEditDiffRequest, type EditDiffRequest } from './openEditDiffWindow'
import { useStaticDiffSource, type StaticDiffFile } from './staticDiffSource'

// One edit of an agent's tool call as a diff source of one file. Its two
// texts come from the tool call itself, which the chat's machine keeps whole,
// so it reads the same for a chat here and for a chat on another machine. An
// edit is recorded as its changed lines and a few lines around them, so the
// two sides are those lines and not the whole file.

type Loaded = { file: StaticDiffFile } | { failure: string }

async function readToolDetail(
  request: EditDiffRequest,
): Promise<{ ok: true; detail: ConversationToolDetail } | { ok: false; message: string }> {
  const far = request.far
  if (!far) return conversationTransportOfKey(request.key).toolDetail({ ...request.key, toolUseId: request.toolUseId })
  const target = { route: far.route, name: far.name }
  try {
    return await withEnvironmentStudio(target, async (client) => {
      const read = await client.conversations.toolDetail(
        { workspaceId: far.workspaceId, agentId: far.agentId },
        request.toolUseId,
      )
      return read.ok ? { ok: true, detail: read.detail } : { ok: false, message: read.message }
    })
  } catch (error) {
    return { ok: false, message: environmentRefusal(target, error).message }
  }
}

async function readEdit(request: EditDiffRequest): Promise<Loaded> {
  const words = copy.auxWindows.editDiffSource
  const result = await readToolDetail(request)
  if (!result.ok) return { failure: result.message }
  if (result.detail.clipped) return { failure: words.onlyPartOfThisEdit }
  const edit = deriveEditHunks(result.detail.input)[request.editIndex]
  if (!edit || edit.limited) return { failure: words.couldNotShowThisEdit }
  const sides = editPreviewSources(edit)
  return { file: { path: shownPath(request), original: sides.original, modified: sides.modified } }
}

/** The file's path as the files column shows it: under the chat's folder when it is in it. */
function shownPath(request: EditDiffRequest): string {
  const root = request.key.workspaceRoot.replace(/[\\/]+$/u, '')
  const path = request.path.replace(/\\/gu, '/')
  const inRoot = root && path.startsWith(`${root.replace(/\\/gu, '/')}/`)
  return (inRoot ? path.slice(root.length + 1) : path).replace(/^\/+/u, '')
}

/** The diff source of one edit, from the window's request. */
export function useEditDiffSource(request: string): DiffSource {
  const input = useMemo(() => parseEditDiffRequest(request), [request])
  const [read, setRead] = useState<{ loaded: Loaded | null; revision: number }>({ loaded: null, revision: 0 })
  useEffect(() => {
    let cancelled = false
    setRead((last) => ({ loaded: null, revision: last.revision }))
    const done = (loaded: Loaded) => {
      if (!cancelled) setRead((last) => ({ loaded, revision: last.revision + 1 }))
    }
    if (!input) done({ failure: copy.auxWindows.auxWindowApp.unknownAuxiliaryWindow })
    else void readEdit(input).then(done, (error: unknown) => done({ failure: errorMessage(error) }))
    return () => {
      cancelled = true
    }
  }, [input])
  const files = useMemo(() => (read.loaded && 'file' in read.loaded ? [read.loaded.file] : null), [read.loaded])
  return useStaticDiffSource({
    root: `edit:${input?.toolUseId ?? ''}/${input?.editIndex ?? 0}`,
    files,
    failure: read.loaded && 'failure' in read.loaded ? read.loaded.failure : null,
    revision: read.revision,
    sides: { base: copy.auxWindows.editDiffSource.before, current: copy.auxWindows.editDiffSource.after },
    ...(input ? { title: copy.auxWindows.editDiffSource.title(input.path.split(/[\\/]/u).pop() || input.path) } : {}),
  })
}
