import type { StudioClient, StudioWebSocketConstructor } from '../../packages/client-runtime/src/public'
import {
  STUDIO_CAPTURE_UPLOADS_CAPABILITY,
  STUDIO_MAX_CLIENT_FRAME_BYTES,
} from '../../packages/studio-protocol/src/public'
import type { createStudioConversationParts } from '../../src/renderer/src/components/panels/agentChat/studioChat'
import { conversationNewChatSeed } from '../../src/renderer/src/components/workspace/conversationSpawnOptions'
import { uploadInPieces } from '../../src/renderer/src/studio/uploadInPieces'
import { defaultAgent } from '../../src/shared/agent-state'
import type { ConversationSessionFrame } from '../../src/shared/conversation-runtime'
import { GATE_WINDOW_ORIGIN, MOCK_PROVIDER } from './client'
import type { Feed } from './feed'

// What the machine legs (ssh.ts, wsl.ts) share: a desktop window's client of
// another machine's own Studio, the New chat it makes there, and the chat
// view's follow of it.

type Parts = ReturnType<typeof createStudioConversationParts>
type Key = { workspaceRoot: string; workspaceId: string; agentId: string }

/** Node's WebSocket, saying the origin a desktop window's says. */
export function windowWebSocket(): StudioWebSocketConstructor {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  return class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin: GATE_WINDOW_ORIGIN } }) as never
    }
  } as unknown as StudioWebSocketConstructor
}

/** The answer, or a throw naming the leg and what was asked when it was refused. */
export function okOf(leg: string) {
  return <T>(result: unknown, what: string): T => {
    const outcome = result as { ok?: boolean; message?: string }
    if (!outcome || outcome.ok === false) throw new Error(`${leg}: ${what}: ${outcome?.message ?? 'no answer'}`)
    return result as T
  }
}

/** Whether `check` holds within `ms`, looking every 200 ms. */
export async function until(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end && !check()) await new Promise((resolve) => setTimeout(resolve, 200))
  return check()
}

/**
 * New chat's walk of that machine's folders, as its folder field asks them of
 * the machine's own Studio (`files.listFolders`): the home folder is answered
 * as a full path, and the project's folder is among the folders of the folder
 * that holds it.
 */
export async function foldersWalkedThere(leg: string, client: StudioClient, projectFolder: string): Promise<void> {
  if (!client.supports('new-chat-folder-browse')) throw new Error(`${leg}: its Studio does not list folders`)
  const home = await client.request('files.listFolders', { path: '~' })
  if (!/^(\/|[A-Za-z]:[\\/])/u.test(home.path))
    throw new Error(`${leg}: the home folder was answered as "${home.path}"`)
  const at = projectFolder.replace(/[\\/]+$/u, '')
  const cut = Math.max(at.lastIndexOf('/'), at.lastIndexOf('\\'))
  const inside = await client.request('files.listFolders', { path: at.slice(0, cut + 1) })
  if (!inside.folders.some((folder) => folder.name === at.slice(cut + 1)))
    throw new Error(`${leg}: the folders beside the project do not list it`)
}

// One picture, as main hands the window a capture of the browser pane.
const CAPTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/**
 * What the tabs beside a chat ask of the chat's own machine: its folder
 * listed, and a picture of a page kept with its project's captures there, at a
 * path that the machine reads back. Text in the folder is found too, by git on
 * a machine that has no ripgrep, and one without either says what to install.
 * `folder` is spelled as `client` takes it.
 */
export async function panesServedThere(
  leg: string,
  client: StudioClient,
  folder: string,
  { git = true }: { git?: boolean } = {},
): Promise<void> {
  await client.request('files.listDirectory', { path: folder })
  const saved = await client.request('files.saveDroppedImage', {
    commandId: `gate-capture-${leg}-${Date.now()}`,
    mediaType: 'image/png',
    dataBase64: CAPTURE,
    folderPath: folder,
    name: 'screenshot-localhost-5173',
  })
  if (!/[\\/]workspaces[\\/][^\\/]+[\\/]browser[\\/]screenshot-localhost-5173-[^\\/]+\.png$/u.test(saved.path))
    throw new Error(`${leg}: the picture was kept at ${saved.path}, not with the project's captures`)
  const read = await client.request('files.readImage', { path: saved.path })
  if (!client.supports(STUDIO_CAPTURE_UPLOADS_CAPABILITY)) throw new Error(`${leg}: a large picture is not taken`)
  // One over the size of a frame goes up in pieces first, as the window sends it.
  const large = Buffer.concat([Buffer.from(CAPTURE, 'base64'), Buffer.alloc(STUDIO_MAX_CLIENT_FRAME_BYTES)])
  const uploadId = await uploadInPieces(
    (method, params) => client.request(method, params),
    { mediaType: 'image/png', name: 'screenshot-large', dataBase64: large.toString('base64') },
    'attachment',
  )
  const kept = await client.request('files.saveDroppedImage', {
    commandId: `gate-large-capture-${leg}-${Date.now()}`,
    mediaType: 'image/png',
    uploadId,
    folderPath: folder,
    name: 'screenshot-large',
  })
  const whole = await client.request('files.readImage', { path: kept.path })
  if (!whole.dataUrl.endsWith(large.toString('base64')))
    throw new Error(`${leg}: the large picture did not read back as it was sent`)
  if (!read.dataUrl.endsWith(CAPTURE)) throw new Error(`${leg}: the picture did not read back as it was sent`)

  const path = `${folder.replace(/[\\/]+$/u, '')}/gate-search.txt`
  await client.request('files.writeText', {
    commandId: `gate-search-${leg}-${Date.now()}`,
    path,
    text: 'one\nthe gate looks for this\n',
  })
  const found = await client.request('files.searchContent', { rootPath: folder, query: 'gate looks' })
  if (!git) {
    if (found.ok || !/Install ripgrep or Git/u.test(found.message))
      throw new Error(`${leg}: a machine with neither ripgrep nor Git did not say so: ${JSON.stringify(found)}`)
    return
  }
  if (!found.ok) throw new Error(`${leg}: the folder's text could not be searched: ${found.message}`)
  const at = found.results.map((entry) => `${entry.name}:${entry.lineNumber}:${entry.column}`)
  if (at.join() !== 'gate-search.txt:2:5') throw new Error(`${leg}: text search found ${at.join() || 'nothing'}`)
}

/**
 * The window's New chat on that machine: the chat's record made in the
 * machine's own registry (as this desktop's copy forwards it), on the fake
 * provider, then its session. Answers the session's id.
 */
export async function newChatThere(input: {
  leg: string
  label: string
  client: StudioClient
  parts: Parts
  key: Key
}): Promise<string> {
  const { client, key } = input
  const ok = okOf(input.leg)
  const seed = conversationNewChatSeed(
    { provider: { ...MOCK_PROVIDER, modelLabel: 'Mock' } },
    { permissionPreset: 'manual' },
  )
  if (!seed) throw new Error(`${input.leg}: the New chat seed names no provider`)
  const theirs = await client.request('workspaceSync.snapshot', {})
  const windowId = String(theirs.state.primaryWorkspaceWindowId)
  const created = await client.request('workspaceSync.dispatch', {
    commandId: `gate-new-chat-${input.leg}`,
    windowId,
    command: {
      type: 'workspace.created',
      payload: {
        workspace: {
          id: key.workspaceId,
          name: 'repo',
          mode: 'standard',
          folderPath: key.workspaceRoot,
          templateId: 'standard',
          layoutModel: { global: {}, borders: [], layout: { type: 'row', children: [] } },
          agents: { [key.agentId]: { ...defaultAgent(key.agentId, key.agentId), ...seed.agentPatch } },
          worktreeState: { containerPath: null, entries: {}, updatedAt: null },
          editorState: { openFiles: [], activeFilePath: null },
          createdAt: Date.now(),
        },
        windowId,
        insert: { kind: 'folder_head', folderPath: key.workspaceRoot },
      },
    },
  })
  ok(created, `New chat on ${input.label}`)
  return ok<{ session: { sessionId: string } }>(await input.parts.startSession!({ ...key, ...MOCK_PROVIDER }), 'start')
    .session.sessionId
}

/**
 * The chat view's follow, into `feed`: from its cursor once it holds one, and
 * followed again from it when a stream ends, as the view does. Answers the stop.
 */
export function followChat(parts: Parts, key: Key, feed: Feed): () => void {
  let stopped = false
  let following: () => void = () => undefined
  const follow = () => {
    if (stopped) return
    following = parts.subscribe(
      {
        key,
        turnLimit: 50,
        ...(feed.cursor === undefined ? {} : { afterSeq: feed.cursor }),
        ...(feed.generation === undefined ? {} : { generation: feed.generation }),
      },
      (frame: ConversationSessionFrame) => {
        if (frame.type === 'snapshot')
          feed.snapshot(frame.page.events, {
            ...(frame.reset ? { reset: true } : {}),
            ...(frame.generation ? { generation: frame.generation } : {}),
          })
        else if (frame.type === 'event') feed.event(frame.event)
        else if (frame.type === 'synchronized') feed.side({ syncs: feed.syncs + 1 })
        else if (frame.type === 'error') {
          feed.side({ lastError: frame.message })
          following()
          if (!stopped) setTimeout(follow, 250)
        }
      },
    )
  }
  follow()
  return () => {
    stopped = true
    following()
  }
}
