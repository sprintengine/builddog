import { useEffect, useRef } from 'react'

import { parseEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import type { StudioEditorDiff, StudioEditorShown } from '../../../../../../packages/studio-protocol/src/public'
import { clientSupports } from '../../../clientCapabilities'
import { openRevealedFile, performEditorReveal } from '../../../hooks/useAgentEditorReveal'
import { isOwnerTyping } from '../../../utils/agentEditorReveal'
import { joinFilePath } from '../../../utils/paths'
import { editorFilesApi, registerServerDocument, type ServerDocument } from '../../../utils/serverDocuments'
import { openDiffTab } from '../../workspace/pane/popout/panePopOutHost'
import { pairedChangesRoot } from '../../auxWindows/diffViewerSource'
import type { ConversationKey } from '../../../../../shared/conversation-runtime'
import type { ConversationTransport } from './conversationTransport'
import type { TranscriptEntry } from './conversationProjection'
import { latestEditorShowId } from './turnFolds'

// What a chat's editor shows, drawn in this window (`editor.open` and
// `editor.open_diff`, server/editor-state). The chat's server keeps it. This
// window reads it when the chat's pane opens, and again each time a call that
// changed it finishes in the transcript. Each opening is drawn once.
//
// Where the content comes from is this client's decision, by how it reaches
// the chat. Only a desktop window on its own local server opens the real file
// by path, in its editor pane and its Diff tab, as before. Every other chat
// (a WSL distribution's, an SSH machine's, a paired desktop's, a place reached
// through a paired machine) and every browser tab reads the file from the
// chat's server and saves it back there (`serverDocuments.ts`), and its diff
// comes from the chat's server (`conversation.changesDiff`). Such a client
// never reads a copy of its own, even one at the same path.
//
// The client that sent the chat's latest message brings it to the front
// (`front`, which the server answers). Every other client opens it behind
// what the person is looking at.

/** Whether this window opens a chat's files by path: a desktop window, on a chat of its own local server. */
export function opensByPath(route: string | null): boolean {
  // A browser tab sends dropped files to its server: it never holds the server's disk.
  if (clientSupports('file-uploads')) return false
  return route === null || parseEnvironmentRoute(route)?.kind === 'local' // chat-locality-allow: where a chat's editor reads its files
}

/** The opening each chat last drew, by the chat as this window reaches it. */
const drawn = new Map<string, string>()

export type ChatEditorPlace = {
  /** The pane the chat is drawn in, whose editor and Diff tab show it. */
  paneWorkspaceId: string
  /** The chat as its transport names it. */
  chatKey: ConversationKey
  /** The chat's id and agent on the machine that holds it. */
  chatId: string
  agentId: string
  /** The route this window reaches the chat's server by; null for the window's own. */
  route: string | null
  machineName: string
  transport: Pick<ConversationTransport, 'readEditorState' | 'readFileView' | 'writeFileView'>
}

/** Draw what the chat's editor shows: on mount, and after each call that changed it. */
export function useChatEditorShown(place: ChatEditorPlace, entries: readonly TranscriptEntry[]): void {
  const latest = latestEditorShowId(entries)
  const placeRef = useRef(place)
  placeRef.current = place
  const { paneWorkspaceId, route } = place
  const { workspaceId, agentId } = place.chatKey
  useEffect(() => {
    const current = placeRef.current
    if (!current.transport.readEditorState) return
    let cancelled = false
    void current.transport
      .readEditorState({ key: current.chatKey })
      .then((read) => {
        if (cancelled || !read.ok || !read.shown) return
        const memo = JSON.stringify([route, workspaceId, agentId, paneWorkspaceId])
        if (drawn.get(memo) === read.shown.id) return
        drawn.set(memo, read.shown.id)
        return drawEditorShown(placeRef.current, read.shown)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [latest, paneWorkspaceId, route, workspaceId, agentId])
}

/** Open what the chat's editor shows, in this window's editor pane and Diff tab. */
export async function drawEditorShown(place: ChatEditorPlace, shown: StudioEditorShown): Promise<void> {
  const { paneWorkspaceId } = place
  const background = !shown.front || isOwnerTyping(paneWorkspaceId)
  if (opensByPath(place.route)) {
    await performEditorReveal(
      { requestId: shown.id, workspaceId: paneWorkspaceId, files: shown.files, diff: shown.diff },
      background ? 'background' : 'foreground',
    )
    return
  }
  // The first file ends up in front: the rest open behind it first, then it.
  const [first, ...rest] = shown.files
  const read = (path: string) => editorFilesApi(paneWorkspaceId).readfile(path)
  for (const file of [...rest, ...(first ? [first] : [])]) {
    registerServerDocument(paneWorkspaceId, file.path, serverDocument(place, file.path))
    await openRevealedFile(paneWorkspaceId, file, { background: file !== first || background, read })
  }
  if (shown.diff) openServerDiff(place, shown.id, shown.diff, background)
}

/** A file of the chat's server, read and saved through the chat. */
function serverDocument(place: ChatEditorPlace, path: string): ServerDocument {
  const { transport, chatKey } = place
  return {
    async read() {
      const read = await transport.readFileView?.({ key: chatKey, path })
      if (!read) throw new Error(path)
      if (!read.ok) throw new Error(read.message)
      return { text: read.text, hash: read.hash }
    },
    async write(text, ifMatch) {
      const written = await transport.writeFileView?.({ key: chatKey, path, text, ifMatch })
      if (!written) return { ok: false, conflict: false }
      if (written.ok) return { ok: true, hash: written.hash }
      return written.conflict ? { ok: false, conflict: true } : { ok: false, conflict: false, message: written.message }
    },
  }
}

/** The repo-relative spelling of a path under the repository, or null. */
function relativeTo(repoRoot: string, path: string | null): string | null {
  if (!path) return null
  const root = repoRoot.replace(/[\\/]+$/u, '')
  return path.startsWith(`${root}/`) || path.startsWith(`${root}\\`)
    ? path.slice(root.length + 1).replace(/\\/gu, '/')
    : null
}

/**
 * The diff in this window's Diff tab, read from the chat's server. A browser
 * tab on a chat of its own server reads that server's git by the repository's
 * path, which is the server's. Every other chat's tab reads the chat's
 * changes from its machine, narrowed to the files that the agent showed.
 */
function openServerDiff(place: ChatEditorPlace, id: string, diff: StudioEditorDiff, background: boolean): void {
  if (place.route === null) {
    void performEditorReveal(
      { requestId: id, workspaceId: place.paneWorkspaceId, files: [], diff },
      background ? 'background' : 'foreground',
    )
    return
  }
  const key = { connectionId: place.route, workspaceId: place.chatId, agentId: place.agentId }
  const focus = relativeTo(diff.repoRoot, diff.focusPath)
  openDiffTab(place.paneWorkspaceId, {
    diff: {
      paired: { ...key, machineName: place.machineName, route: place.route },
      focusPath: focus ? joinFilePath(pairedChangesRoot(key), focus) : null,
      focusKind: null,
      reveal: {
        key: id,
        paths: diff.paths ?? diff.files,
        // The machine reads the working tree, the whole branch, or one commit.
        step: diff.step ?? { kind: 'uncommitted' },
        ...(diff.focusRange ? { range: diff.focusRange } : {}),
        side: diff.focusSide,
        ...(diff.elsewhere ? { elsewhere: true } : {}),
      },
    },
    ...(background ? { activate: false } : {}),
    focus: false,
  })
}
