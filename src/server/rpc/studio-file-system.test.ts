import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import {
  STUDIO_FILE_SYSTEM_METHODS,
  STUDIO_MAX_CLIENT_FRAME_BYTES,
  STUDIO_UPLOAD_CHUNK_BYTES,
  type StudioFileSystemMethod,
  type StudioScope,
} from '../../../packages/studio-protocol/src/public'
import { createStudioFileSystem, type StudioFileSystem } from '../files/studio-file-system'
import { MAX_ATTACH_IMAGE_READ_BYTES, MAX_MEDIA_READ_BYTES } from '../../main/filesystem-read-limits'
import {
  connectLineClient,
  createFakeBackend,
  hello,
  OWNER_TOKEN,
  pairFakeClient,
  startTestServer,
} from './studio-rpc.test-helper'
import { studioWindowGrant } from './studio-frame-port'
import { createStudioRpcRouter } from './studio-rpc-router'
import type { StudioEditorSaveHooks } from './studio-file-system'

// The files on this machine by path (`file-system`, and the search, stat,
// picture and repository-root reads `chat.ts` declares) over the owner
// socket, on a real disk: what an owner does, what a paired app may name
// (never a path whose real place is outside the folders Studio knows, by `..`
// or by a link), what each grant reaches, and an owner's `ssh://` path.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A workspace folder Studio knows, a store it reads in, and a folder outside both with a secret in it. */
function disk() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'studio-file-system-')))
  cleanups.push(() => rmSync(base, { recursive: true, force: true }))
  const workspace = join(base, 'workspace')
  const store = join(base, 'store')
  const outside = join(base, 'outside')
  for (const folder of [workspace, store, outside, join(workspace, 'sub')]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(workspace, 'a.txt'), 'alpha')
  writeFileSync(join(store, 'sent.txt'), 'sent')
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  // A link inside the workspace that leads out of it.
  symlinkSync(outside, join(workspace, 'link'))
  return { base, workspace, store, outside }
}

async function serve(
  options: {
    trash?: (path: string) => Promise<void>
    files?: boolean
    saveCapture?: StudioFileSystem['saveCapture']
    editorSaveHooks?: StudioEditorSaveHooks
  } = {},
) {
  const at = disk()
  const trashed: string[] = []
  const started = await startTestServer({
    ...(options.editorSaveHooks ? { editorSaveHooks: options.editorSaveHooks } : {}),
    ...(options.files === false
      ? {}
      : {
          fileSystem: {
            ...createStudioFileSystem({
              readableRoots: () => [at.workspace, at.store],
              writableRoots: () => [at.workspace],
              trash:
                options.trash ??
                (async (path) => {
                  trashed.push(path)
                  rmSync(path, { recursive: true })
                }),
            }),
            ...(options.saveCapture ? { saveCapture: options.saveCapture } : {}),
          },
        }),
  })
  cleanups.push(() => started.dispose())
  return { started, trashed, ...at }
}

async function client(path: string, token: string) {
  const line = await connectLineClient(path)
  cleanups.push(() => line.close())
  line.send(hello({ token }))
  const welcome = await line.next((frame) => frame.t === 'welcome')
  let seq = 0
  return {
    line,
    welcome,
    async request(method: string, params: unknown) {
      const id = `r${++seq}`
      line.send({ t: 'req', id, method, params })
      return line.next((frame) => frame.t === 'res' && frame.id === id)
    },
    async subscribe(topic: string, params: unknown) {
      const id = `s${++seq}`
      line.send({ t: 'sub', id, topic, params })
      return id
    },
  }
}

type Frame = { t: string; ok?: boolean; error?: { code: string }; result?: unknown }
const codeOf = (frame: Frame) => (frame.t === 'res' && !frame.ok ? (frame.error?.code ?? null) : null)
const resultOf = <T>(frame: Frame) => {
  assert.equal(codeOf(frame), null, JSON.stringify(frame))
  return frame.result as T
}

let commands = 0
const cid = () => `c${++commands}`

/** Each method with params its validator takes, inside the workspace. */
function calls(workspace: string): Record<StudioFileSystemMethod, Record<string, unknown>> {
  return {
    'files.listDirectory': { path: workspace },
    'files.listFolders': { path: workspace },
    'files.readText': { path: join(workspace, 'a.txt') },
    'files.exists': { path: join(workspace, 'a.txt') },
    'files.checkWorkspaceFolder': { path: workspace },
    'files.projectLogo': { folderPath: workspace },
    'files.projectIcon': { path: join(workspace, 'a.txt') },
    'files.searchContent': { rootPath: workspace, query: '' },
    'files.cancelContentSearch': {},
    'files.defaultWorkspaceParent': {},
    'files.writeText': { commandId: cid(), path: join(workspace, 'w.txt'), text: 'w' },
    'files.saveDroppedImage': { commandId: cid(), mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' },
    'files.createFile': { commandId: cid(), parentPath: workspace, name: 'new.txt' },
    'files.createDirectory': { commandId: cid(), parentPath: workspace, name: 'dir', existing: 'keep' },
    'files.rename': { commandId: cid(), path: join(workspace, 'a.txt'), name: 'b.txt' },
    'files.copy': {
      commandId: cid(),
      path: join(workspace, 'b.txt'),
      toFolder: join(workspace, 'sub'),
      onConflict: 'rename',
    },
    'files.move': { commandId: cid(), path: join(workspace, 'new.txt'), toFolder: join(workspace, 'sub') },
    'files.trash': { commandId: cid(), path: join(workspace, 'w.txt') },
  }
}

const WRITES = new Set(
  Object.entries(STUDIO_FILE_SYSTEM_METHODS)
    .filter(([, spec]) => spec.mutation)
    .map(([m]) => m),
)

test('every method of the family has a call here, and none is an owner’s alone', () => {
  assert.deepEqual(Object.keys(calls('/w')).sort(), Object.keys(STUDIO_FILE_SYSTEM_METHODS).sort())
  for (const [method, spec] of Object.entries(STUDIO_FILE_SYSTEM_METHODS))
    assert.deepEqual(
      [method, spec.owner, spec.scope],
      // Listing where a chat may start is held as starting one there is.
      [
        method,
        undefined,
        method === 'files.listFolders' ? 'conversation:create' : spec.mutation ? 'files:write' : 'files:read',
      ],
    )
})

test('a Studio advertises its files by path only where its core gives them', async () => {
  const without = await serve({ files: false })
  const owner = await client(without.started.path, OWNER_TOKEN)
  const caps = (welcome: Frame) => (welcome as unknown as { capabilities: string[] }).capabilities
  assert.equal(caps(owner.welcome).includes('file-system'), false)
  assert.equal(caps(owner.welcome).includes('files-mention'), false)
  assert.equal(codeOf(await owner.request('files.exists', { path: '/' })), 'unavailable')
  const served = await serve()
  const window = await client(served.started.path, OWNER_TOKEN)
  assert.equal(caps(window.welcome).includes('file-system'), true)
  // The search, stat and picture reads are the core's now, with no chat surface beside it.
  assert.equal(caps(window.welcome).includes('files-mention'), true)
  assert.equal(codeOf(await window.request('files.stat', { path: served.workspace })), null)
})

test('a picture read to be attached may be larger than a preview, up to what one answer carries', async () => {
  const { started, workspace } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  const screenshot = join(workspace, 'Screenshot.png')
  writeFileSync(screenshot, Buffer.alloc(12 * 1024 * 1024, 0x89))
  // A preview is still held to its own, smaller ceiling.
  assert.equal(codeOf(await owner.request('files.readImage', { path: screenshot })), 'unavailable')
  const attached = resultOf<{ dataUrl: string }>(
    await owner.request('files.readImage', { path: screenshot, purpose: 'attach' }),
  )
  assert.match(attached.dataUrl, /^data:image\/png;base64,/u)
  // The largest file that may be attached still fits in one answer once it is base64.
  const largest = join(workspace, 'largest.png')
  writeFileSync(largest, Buffer.alloc(MAX_ATTACH_IMAGE_READ_BYTES, 0x89))
  // A picture over it is refused in words that say how large it is, not as a failure.
  const over = join(workspace, 'over.png')
  writeFileSync(over, Buffer.alloc(MAX_ATTACH_IMAGE_READ_BYTES + 1024 * 1024, 0x89))
  const refused = (await owner.request('files.readImage', { path: over, purpose: 'attach' })) as Frame & {
    error?: { message?: string }
  }
  assert.equal(codeOf(refused), 'too_large')
  assert.equal(refused.error?.message, 'it is 21.0 MiB, and the limit for images is 20.0 MiB.')
  const read = resultOf<{ dataUrl: string }>(
    await owner.request('files.readImage', { path: largest, purpose: 'attach' }),
  )
  assert.equal(
    Buffer.from(read.dataUrl.slice(read.dataUrl.indexOf(',') + 1), 'base64').length,
    MAX_ATTACH_IMAGE_READ_BYTES,
  )
  assert.equal(
    codeOf(await owner.request('files.readImage', { path: screenshot, purpose: 'thumbnail' })),
    'invalid_params',
  )
})

test('a video or a sound is read only to be played, from the same folders as every file', async () => {
  const { started, workspace, outside } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  const demo = join(workspace, 'demo.mp4')
  writeFileSync(demo, 'video')
  writeFileSync(join(workspace, 'shot.png'), 'png')
  const play = (path: string) => owner.request('files.readImage', { path, purpose: 'play' })
  assert.equal(
    resultOf<{ dataUrl: string }>(await play(demo)).dataUrl,
    `data:video/mp4;base64,${Buffer.from('video').toString('base64')}`,
  )
  assert.equal(codeOf(await owner.request('files.readImage', { path: demo })), 'unavailable')
  // Nothing but a video or a sound is handed over as one.
  assert.equal(codeOf(await play(join(workspace, 'shot.png'))), 'unavailable')
  assert.equal(codeOf(await play(join(workspace, 'a.txt'))), 'unavailable')
  const long = join(workspace, 'long.mov')
  writeFileSync(long, Buffer.alloc(MAX_MEDIA_READ_BYTES + 1))
  assert.equal(codeOf(await play(long)), 'too_large')
  // A link out of the folders is no way in, and a paired app is told only that nothing is there.
  writeFileSync(join(outside, 'private.mp4'), 'private')
  symlinkSync(join(outside, 'private.mp4'), join(workspace, 'link.mp4'))
  const app = await client(started.path, pairFakeClient(started.auth, 'app', ['files:read']))
  assert.equal(codeOf(await app.request('files.readImage', { path: demo, purpose: 'play' })), null)
  for (const path of [join(outside, 'private.mp4'), join(workspace, 'link.mp4')])
    assert.equal(codeOf(await app.request('files.readImage', { path, purpose: 'play' })), 'not_found', path)
})

test('an owner reads, writes, renames, copies, moves and trashes on this disk', async () => {
  const { started, workspace, outside, trashed } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  for (const [method, params] of Object.entries(calls(workspace)))
    assert.deepEqual([method, codeOf(await owner.request(method, params))], [method, null])
  assert.equal(readFileSync(join(workspace, 'sub', 'b copy.txt'), 'utf8'), 'alpha')
  assert.equal(existsSync(join(workspace, 'sub', 'new.txt')), true)
  assert.deepEqual(trashed, [join(workspace, 'w.txt')])
  // An owner names any path on this disk, outside the workspace too.
  assert.deepEqual(resultOf(await owner.request('files.readText', { path: join(outside, 'secret.txt') })), {
    text: 'secret',
  })
  // A taken name is refused, and a copy that may overwrite does.
  writeFileSync(join(workspace, 'c.txt'), 'c')
  const into = { path: join(workspace, 'c.txt'), toFolder: join(workspace, 'sub') }
  assert.equal(codeOf(await owner.request('files.copy', { ...into, onConflict: 'fail', commandId: cid() })), null)
  assert.equal(
    codeOf(await owner.request('files.copy', { ...into, onConflict: 'fail', commandId: cid() })),
    'unavailable',
  )
  writeFileSync(join(workspace, 'c.txt'), 'c2')
  assert.equal(codeOf(await owner.request('files.copy', { ...into, onConflict: 'overwrite', commandId: cid() })), null)
  assert.equal(readFileSync(join(workspace, 'sub', 'c.txt'), 'utf8'), 'c2')
  // A name is one name, never a path.
  const climbing = { commandId: cid(), parentPath: workspace, name: '../escape.txt' }
  assert.equal(codeOf(await owner.request('files.createFile', climbing)), 'invalid_params')
})

test('a retried write is answered with its first outcome, not carried out again', async () => {
  const { started, workspace } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  const create = { commandId: 'once', parentPath: workspace, name: 'once.txt' }
  const first = resultOf<{ path: string }>(await owner.request('files.createFile', create))
  const again = resultOf<{ path: string }>(await owner.request('files.createFile', create))
  assert.deepEqual(again, first)
})

test('a paired app names only what is really inside the folders Studio knows, by `..` or by a link', async () => {
  const { started, workspace, store, outside, trashed } = await serve()
  const scopes: StudioScope[] = ['files:read', 'files:write']
  const app = await client(started.path, pairFakeClient(started.auth, 'app', scopes))
  // Inside: answered.
  assert.deepEqual(resultOf(await app.request('files.readText', { path: join(workspace, 'a.txt') })), { text: 'alpha' })
  assert.deepEqual(resultOf(await app.request('files.readText', { path: join(store, 'sent.txt') })), { text: 'sent' })
  const secret = join(outside, 'secret.txt')
  const climbs = `${workspace}/../outside/secret.txt`
  const linked = join(workspace, 'link', 'secret.txt')
  for (const path of [secret, climbs, linked, `${workspace}/sub/../../outside/secret.txt`]) {
    for (const method of ['files.readText', 'files.stat', 'files.checkWorkspaceFolder'])
      assert.deepEqual([method, path, codeOf(await app.request(method, { path }))], [method, path, 'not_found'])
    assert.deepEqual(resultOf(await app.request('files.exists', { path })), { exists: false })
  }
  for (const path of [outside, join(workspace, 'link'), `${workspace}/../outside`])
    assert.equal(codeOf(await app.request('files.listDirectory', { path })), 'not_found')
  assert.equal(codeOf(await app.request('files.search', { rootPath: outside, query: 'secret' })), 'not_found')
  assert.equal(
    codeOf(await app.request('files.searchContent', { rootPath: join(workspace, 'link'), query: 's' })),
    'not_found',
  )
  assert.deepEqual(resultOf(await app.request('files.projectLogo', { folderPath: outside })), { logo: null })

  // Writes: only inside the workspace's own folder, never through a link out of it.
  const refusedWrites: Array<[string, Record<string, unknown>]> = [
    ['files.writeText', { path: join(workspace, 'link', 'planted.txt'), text: 'x' }],
    ['files.writeText', { path: `${workspace}/../outside/planted.txt`, text: 'x' }],
    ['files.writeText', { path: join(store, 'planted.txt'), text: 'x' }],
    ['files.createFile', { parentPath: join(workspace, 'link'), name: 'planted.txt' }],
    ['files.createDirectory', { parentPath: outside, name: 'planted' }],
    [
      'files.saveDroppedImage',
      { folderPath: outside, name: 'shot', mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' },
    ],
    ['files.rename', { path: secret, name: 'gone.txt' }],
    ['files.move', { path: join(workspace, 'a.txt'), toFolder: join(workspace, 'link') }],
    ['files.copy', { path: secret, toFolder: workspace, onConflict: 'rename' }],
    ['files.copy', { path: join(workspace, 'a.txt'), toFolder: outside, onConflict: 'rename' }],
    ['files.trash', { path: linked }],
    // The workspace's own folder is not renamed, moved or trashed by an app.
    ['files.rename', { path: workspace, name: 'renamed' }],
    ['files.trash', { path: workspace }],
    ['files.move', { path: workspace, toFolder: store }],
  ]
  for (const [method, params] of refusedWrites)
    assert.deepEqual(
      [method, params, codeOf(await app.request(method, { ...params, commandId: cid() }))],
      [method, params, 'not_found'],
    )
  assert.equal(existsSync(join(outside, 'planted.txt')), false)
  assert.equal(existsSync(join(store, 'planted.txt')), false)
  assert.equal(readFileSync(secret, 'utf8'), 'secret')
  assert.deepEqual(trashed, [])

  // Inside, it writes, and a copy from Studio's stores into the workspace is fine.
  assert.equal(
    codeOf(await app.request('files.writeText', { path: join(workspace, 'ok.txt'), text: 'ok', commandId: cid() })),
    null,
  )
  assert.equal(
    codeOf(
      await app.request('files.copy', {
        path: join(store, 'sent.txt'),
        toFolder: workspace,
        onConflict: 'fail',
        commandId: cid(),
      }),
    ),
    null,
  )
  assert.equal(readFileSync(join(workspace, 'ok.txt'), 'utf8'), 'ok')

  // A folder outside is not watched.
  const watched = await app.subscribe('files.watchPath', { path: join(workspace, 'link') })
  const failed = await app.line.next((frame) => frame.t === 'subFailed' && frame.sub === watched)
  assert.equal(failed.t === 'subFailed' && failed.code, 'not_found')
  // Nor is a path on an SSH machine named.
  assert.equal(codeOf(await app.request('files.readText', { path: 'ssh://build-box/etc/hosts' })), 'not_found')
})

test('a capture too large for a frame is sent up in pieces, kept in its project, and spent once', async () => {
  const bytes = Buffer.alloc(STUDIO_MAX_CLIENT_FRAME_BYTES + 1, 7)
  const kept: Array<{ folder: string; name: string; mediaType: string; whole: boolean }> = []
  let full = true
  const { started, workspace, outside } = await serve({
    saveCapture: async (folder, name, input) => {
      if (full) throw new Error('No space left on the disk.')
      kept.push({ folder, name, mediaType: input.mediaType, whole: bytes.toString('base64') === input.dataBase64 })
      return join(folder, 'kept.png')
    },
  })
  const owner = await client(started.path, OWNER_TOKEN)
  const { uploadId } = resultOf<{ uploadId: string }>(
    await owner.request('uploads.begin', {
      mediaType: 'image/png',
      name: 'shot',
      byteLength: bytes.length,
      purpose: 'attachment',
    }),
  )
  for (let offset = 0; offset < bytes.length; offset += STUDIO_UPLOAD_CHUNK_BYTES)
    resultOf(
      await owner.request('uploads.append', {
        uploadId,
        offset,
        dataBase64: bytes.subarray(offset, offset + STUDIO_UPLOAD_CHUNK_BYTES).toString('base64'),
      }),
    )
  const save = (params: Record<string, unknown> = {}) =>
    owner.request('files.saveDroppedImage', {
      commandId: cid(),
      mediaType: 'image/png',
      name: 'shot',
      folderPath: workspace,
      uploadId,
      ...params,
    })
  // Another client's upload is not there, and one without a folder is no capture.
  const app = await client(started.path, pairFakeClient(started.auth, 'app', ['files:read', 'files:write']))
  assert.equal(
    codeOf(
      await app.request('files.saveDroppedImage', {
        commandId: cid(),
        mediaType: 'image/png',
        folderPath: workspace,
        uploadId,
      }),
    ),
    'not_found',
  )
  assert.equal(codeOf(await save({ folderPath: undefined })), 'invalid_params')
  // A save that fails gives the upload back, for another try.
  assert.equal(codeOf(await save()), 'unavailable')
  full = false
  assert.deepEqual(resultOf(await save()), { path: join(workspace, 'kept.png') })
  assert.deepEqual(kept, [{ folder: workspace, name: 'shot', mediaType: 'image/png', whole: true }])
  assert.equal(codeOf(await save()), 'invalid_params', 'it was spent')
  assert.equal(existsSync(join(outside, 'kept.png')), false)
})

test('each grant reaches what its scopes name, and nothing more', async () => {
  const { started, workspace } = await serve()
  const reader = await client(started.path, pairFakeClient(started.auth, 'reader', ['files:read']))
  const chats = await client(started.path, pairFakeClient(started.auth, 'chats', ['conversation:read']))
  for (const [method, params] of Object.entries(calls(workspace))) {
    assert.deepEqual(
      [method, codeOf(await reader.request(method, params))].map((v) => (v === 'not_found' ? null : v)),
      // The files' reader starts no chat, so it lists no folders for one either.
      [method, WRITES.has(method) || method === 'files.listFolders' ? 'scope_required' : null],
    )
    assert.deepEqual([method, codeOf(await chats.request(method, params))], [method, 'scope_required'])
  }
  const id = await chats.subscribe('files.watchPath', { path: workspace })
  const failed = await chats.line.next((frame) => frame.t === 'subFailed' && frame.sub === id)
  assert.equal(failed.t === 'subFailed' && failed.code, 'scope_required')
})

test('the folders inside a folder are listed for whoever may start a chat there, and for nobody else', async () => {
  const { started, base, workspace, store, outside } = await serve()
  mkdirSync(join(workspace, 'repo', '.git'), { recursive: true })
  mkdirSync(join(workspace, '.hidden'))
  type Listed = { path: string; folders: Array<{ name: string; repository?: true }>; truncated?: true }

  // An owner names any folder: folders only, a link to one included, a repository marked.
  const owner = await client(started.path, OWNER_TOKEN)
  const caps = (owner.welcome as unknown as { capabilities: string[] }).capabilities
  assert.equal(caps.includes('new-chat-folder-browse'), true)
  assert.deepEqual(resultOf<Listed>(await owner.request('files.listFolders', { path: `${workspace}/` })), {
    path: workspace,
    folders: [{ name: '.hidden' }, { name: 'link' }, { name: 'repo', repository: true }, { name: 'sub' }],
  })
  assert.deepEqual(
    resultOf<Listed>(await owner.request('files.listFolders', { path: base })).folders.map((folder) => folder.name),
    ['outside', 'store', 'workspace'],
  )
  // `~` is the home folder, answered as its full path.
  const home = resultOf<Listed>(await owner.request('files.listFolders', { path: '~' }))
  assert.equal(home.path, homedir())
  assert.equal(resultOf<Listed>(await owner.request('files.listFolders', { path: '~/' })).path, homedir())
  // A folder that is not there, a file, and a path that is not a full one are answered as not there.
  for (const path of [join(base, 'missing'), join(workspace, 'a.txt'), 'relative/folder'])
    assert.deepEqual([path, codeOf(await owner.request('files.listFolders', { path }))], [path, 'not_found'])

  // A paired app that starts chats lists only inside a folder it may start one in.
  const starter = await client(started.path, pairFakeClient(started.auth, 'starter', ['conversation:create']))
  assert.deepEqual(
    resultOf<Listed>(await starter.request('files.listFolders', { path: workspace })).folders.map((f) => f.name),
    ['.hidden', 'link', 'repo', 'sub'],
  )
  // The store is read, never changed, so no chat starts there; a link and `..` lead nowhere else, and `~` is not known.
  for (const path of [outside, base, store, join(workspace, 'link'), `${workspace}/../outside`, '~', '/'])
    assert.deepEqual([path, codeOf(await starter.request('files.listFolders', { path }))], [path, 'not_found'])

  // Reading files, or reading chats, is not starting one.
  for (const scopes of [['files:read', 'files:write'], ['conversation:read']] as StudioScope[][]) {
    const other = await client(started.path, pairFakeClient(started.auth, scopes.join('+'), scopes))
    assert.equal(codeOf(await other.request('files.listFolders', { path: workspace })), 'scope_required')
  }
})

test('a Studio without its files says no folder listing either', async () => {
  const without = await serve({ files: false })
  const owner = await client(without.started.path, OWNER_TOKEN)
  const caps = (owner.welcome as unknown as { capabilities: string[] }).capabilities
  assert.equal(caps.includes('new-chat-folder-browse'), false)
  assert.equal(codeOf(await owner.request('files.listFolders', { path: '/' })), 'unavailable')
})

test('an owner hears what changes in a folder it watches', async () => {
  const { started, workspace } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  const id = await owner.subscribe('files.watchPath', { path: workspace })
  await new Promise((resolve) => setTimeout(resolve, 150))
  writeFileSync(join(workspace, 'fresh.txt'), 'fresh')
  const pushed = await owner.line.next((frame) => frame.t === 'push' && frame.sub === id, 5_000)
  assert.equal(pushed.t, 'push')
  const missing = await owner.subscribe('files.watchPath', { path: join(workspace, 'nowhere') })
  const failed = await owner.line.next((frame) => frame.t === 'subFailed' && frame.sub === missing)
  assert.equal(failed.t === 'subFailed', true)
})

test('an owner’s path on an SSH machine or a paired desktop is refused in words, never read on this disk', async () => {
  const { started, workspace } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  // That machine's own Studio answers for it: the window asks it there. The
  // same plain path here (this workspace) is never what answers.
  for (const app of [`ssh://build-box${workspace}`, `paired://tnc_abc${workspace}`])
    for (const [method, params] of [
      ['files.listDirectory', { path: app }],
      ['files.readText', { path: `${app}/a.txt` }],
      ['files.stat', { path: app }],
      ['files.search', { rootPath: app, query: 'a' }],
      ['files.repoRoot', { folderPath: app }],
      ['files.createFile', { commandId: cid(), parentPath: app, name: 'x' }],
    ] as const) {
      const frame = await owner.request(method, params)
      assert.deepEqual([method, codeOf(frame)], [method, 'unavailable'])
      assert.match(frame.t === 'res' && !frame.ok ? (frame.error?.message ?? '') : '', /another machine/)
    }
  const app = `ssh://build-box${workspace}`
  assert.deepEqual(resultOf(await owner.request('files.exists', { path: app })), { exists: false })
  const watched = await owner.subscribe('files.watchPath', { path: app })
  const failed = await owner.line.next((frame) => frame.t === 'subFailed' && frame.sub === watched)
  assert.equal(failed.t === 'subFailed' && failed.code, 'unavailable')
})

test('a paired app’s ~/ path is the file in the home folder, held to the same folders', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'studio-file-system-home-')))
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  process.env.HOME = home
  process.env.USERPROFILE = home
  cleanups.push(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(home, { recursive: true, force: true })
  })
  mkdirSync(join(home, 'Desktop'))
  writeFileSync(join(home, 'Desktop', 'shot.png'), Buffer.from('iVBORw0KGgo=', 'base64'))
  writeFileSync(join(home, 'elsewhere.png'), Buffer.from('iVBORw0KGgo=', 'base64'))
  const started = await startTestServer({
    fileSystem: createStudioFileSystem({ readableRoots: () => [join(home, 'Desktop')], writableRoots: () => [] }),
  })
  cleanups.push(() => started.dispose())
  const app = await client(started.path, pairFakeClient(started.auth, 'app', ['files:read']))
  const read = resultOf<{ dataUrl: string }>(await app.request('files.readImage', { path: '~/Desktop/shot.png' }))
  assert.match(read.dataUrl, /^data:image\/png;base64,/)
  assert.equal(codeOf(await app.request('files.readImage', { path: '~/Desktop/../Desktop/shot.png' })), 'not_found')
  assert.equal(codeOf(await app.request('files.readImage', { path: '~/elsewhere.png' })), 'not_found')
})

test('a grant that is not an owner’s names only the folders Studio knows; an owner’s names any, on any connection', async () => {
  const at = disk()
  const router = createStudioRpcRouter({
    backend: createFakeBackend(),
    info: () => ({}) as never,
    fileSystem: createStudioFileSystem({ readableRoots: () => [at.workspace], writableRoots: () => [at.workspace] }),
  })
  cleanups.push(() => router.close())
  const owner = studioWindowGrant()
  const app = { ...owner, clientId: 'app', name: 'app', owner: false }
  const remote = { connectionId: 't', slot: 1, ownWindow: false, audited: true }
  const window = { connectionId: 'w', slot: 2, ownWindow: true }
  const ask = (grant: typeof owner, method: string, params: unknown, context: object) =>
    router.handle(grant, method as never, params as never, context as never)
  const code = (answer: { ok: boolean; error?: { code: string } }) => (answer.ok ? null : answer.error!.code)
  const secret = join(at.outside, 'secret.txt')
  for (const [method, params] of [
    ['files.readText', { path: secret }],
    ['files.stat', { path: secret }],
    ['files.readImage', { path: secret }],
    ['files.search', { rootPath: at.outside, query: 'a' }],
    ['files.repoRoot', { folderPath: at.outside }],
  ] as const) {
    assert.deepEqual([method, code(await ask(app, method, params, remote))], [method, 'not_found'])
    assert.notEqual(code(await ask(owner, method, params, remote)), 'not_found', method)
    assert.notEqual(code(await ask(owner, method, params, window)), 'not_found', method)
  }
  assert.equal(code(await ask(app, 'files.readText', { path: join(at.workspace, 'a.txt') }, remote)), null)
  assert.equal(code(await ask(app, 'files.repoRoot', { folderPath: at.workspace }, remote)), null)
})

test('a closed connection’s searches end, in a slot clear of any window’s', async () => {
  const at = disk()
  const real = createStudioFileSystem({ readableRoots: () => [at.workspace], writableRoots: () => [at.workspace] })
  const slots = { searched: [] as number[], released: [] as number[] }
  const started = await startTestServer({
    fileSystem: {
      ...real,
      searchFiles: async (slot, input) => {
        slots.searched.push(slot)
        return real.searchFiles(slot, input)
      },
      releaseSlot: (slot) => {
        slots.released.push(slot)
        real.releaseSlot(slot)
      },
    },
  })
  cleanups.push(() => started.dispose())
  const owner = await client(started.path, OWNER_TOKEN)
  assert.equal(codeOf(await owner.request('files.search', { rootPath: at.workspace, query: 'a' })), null)
  owner.line.close()
  for (let tries = 0; slots.released.length === 0 && tries < 50; tries++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(slots.released, slots.searched)
  assert.ok(slots.searched[0]! >= 1_000_000_000, 'its slot is clear of any window’s webContents id')
})

test('a save the person made meets the extensions’ save hooks where the file is: changed, refused, or left alone', async () => {
  const asked: Array<{
    path: string
    text: string
    owner: boolean
    workspaceId: string | null
    languageId: string | null
  }> = []
  const { started, workspace } = await serve({
    editorSaveHooks: ({ path, text, grant, workspaceId, languageId }) => {
      asked.push({ path, text, owner: grant.owner, workspaceId, languageId })
      if (text.includes('TODO'))
        return Promise.resolve({
          ok: false,
          message: 'The extension "Lint" (local.lint) blocked this: a TODO is left.',
        })
      return Promise.resolve({ ok: true, text: text.trimEnd() + '\n' })
    },
  })
  const owner = await client(started.path, OWNER_TOKEN)
  const file = join(workspace, 'saved.txt')

  // Changed: the hook's text is written, and answered.
  // The editor says which workspace the file was opened in, and its language.
  const saved = await owner.request('files.writeText', {
    commandId: cid(),
    path: file,
    text: 'one   \n\n',
    save: { workspaceId: 'ws-1', languageId: 'plaintext' },
  })
  assert.deepEqual(resultOf(saved), { text: 'one\n' })
  assert.equal(readFileSync(file, 'utf8'), 'one\n')
  assert.deepEqual(asked, [
    { path: file, text: 'one   \n\n', owner: true, workspaceId: 'ws-1', languageId: 'plaintext' },
  ])

  // Refused: nothing is written, and the refusal names the extension.
  const refused = await owner.request('files.writeText', { commandId: cid(), path: file, text: 'TODO', save: {} })
  assert.equal(codeOf(refused), 'refused_by_extension')
  assert.match((refused as { error?: { message?: string } }).error?.message ?? '', /"Lint" \(local\.lint\)/u)
  assert.equal(readFileSync(file, 'utf8'), 'one\n')

  // Any other write is not a save the person made: no hook.
  assert.deepEqual(resultOf(await owner.request('files.writeText', { commandId: cid(), path: file, text: 'TODO' })), {})
  assert.equal(readFileSync(file, 'utf8'), 'TODO')
  assert.equal(asked.length, 2)
})

test('a write made on the file as it was last read is refused, and nothing written, once that file has changed', async () => {
  const { started, workspace } = await serve()
  const owner = await client(started.path, OWNER_TOKEN)
  const file = join(workspace, 'notes.md')
  const hashOf = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
  writeFileSync(file, 'as read\n')

  // The file is as the editor read it: the write lands.
  const landed = await owner.request('files.writeText', {
    commandId: cid(),
    path: file,
    text: 'edited\n',
    ifTextHash: hashOf('as read\n'),
  })
  assert.deepEqual(resultOf(landed), {})
  assert.equal(readFileSync(file, 'utf8'), 'edited\n')

  // An agent wrote it since: the newer version stays, and the editor is told.
  writeFileSync(file, 'the agent wrote this\n')
  const stale = await owner.request('files.writeText', {
    commandId: cid(),
    path: file,
    text: 'my edit\n',
    ifTextHash: hashOf('edited\n'),
  })
  assert.equal(codeOf(stale), 'conflict')
  assert.equal(readFileSync(file, 'utf8'), 'the agent wrote this\n')

  // A file removed since is not made again.
  rmSync(file)
  const gone = await owner.request('files.writeText', {
    commandId: cid(),
    path: file,
    text: 'my edit\n',
    ifTextHash: hashOf('edited\n'),
  })
  assert.equal(codeOf(gone), 'conflict')
  assert.equal(existsSync(file), false)

  // A precondition that is not a hash is refused as a bad ask.
  const malformed = await owner.request('files.writeText', {
    commandId: cid(),
    path: file,
    text: 'x',
    ifTextHash: 'abc',
  })
  assert.equal(codeOf(malformed), 'invalid_params')
})
