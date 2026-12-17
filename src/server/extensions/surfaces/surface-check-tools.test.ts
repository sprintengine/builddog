import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  action,
  bind,
  definePanel,
  Input,
  Stack,
  Text,
  type SurfacePanel,
} from '../../../../packages/extension-sdk/src/surfaces'
import { studioGrantPrincipal } from '../../../../packages/studio-protocol/src/public'
import { runAsInvoker, type ExtensionInvoker } from '../../../main/module-host/extension-invocation'
import type { ModuleLifecycle } from '../../../main/modules/module-lifecycle'
import { tailnetDeviceStudioScopes } from '../../../shared/tailnet'
import type { McpConnectionContext, McpToolResult } from '../../../shared/modules/mcp-tools'
import { createSurfacePanelHub, type SurfaceWorkerPort } from './surface-hub'
import { boundedLists, createExtensionDevPanelTool, loadOnce, outlinePanel } from './surface-check-tools'

const MODULE_ID = 'local.notes'

/**
 * A panel that hears every change of its box: each one goes to the worker,
 * which writes what it heard, and who sent it, under the box.
 */
function notesPanel(): SurfacePanel {
  return definePanel({
    id: 'notes',
    layout: Stack({
      children: [
        Input({ label: 'Note', value: bind('/view/note'), onChange: action('note.change') }),
        Text({ text: bind('/view/heard') }),
        Text({ text: bind('/view/who') }),
      ],
    }),
    view: () => ({ note: '', heard: '', who: '' }),
    actions: {
      'note.change': ({ context, view, viewer }) => {
        view.write('/view/heard', String(context.$event ?? ''))
        view.write('/view/who', viewer.invoker.clientId)
      },
    },
  })
}

/** The tool over a real surface hub, whose worker is the panel itself, run in this process. */
function harness(panel: SurfacePanel = notesPanel(), waits?: { firstDrawMs?: number; stepAnswerMs?: number }) {
  // The hub and the port refer to each other: the worker's envelopes go back through the hub.
  let hub: ReturnType<typeof createSurfacePanelHub> | null = null
  const port: SurfaceWorkerPort = {
    surfaceStanding: () => 'declared',
    surfaceCall: async (extension, call) => {
      // The worker's own protocol types are the SDK's, written again on the server's side.
      if (call.kind === 'surface-subscribe') {
        const id = call.viewer.id
        await panel.server.subscribe({
          ...call.viewer,
          send: (down: unknown) => hub!.workers.down(extension, id, JSON.stringify(down)),
          close: () => undefined,
        } as never)
      } else if (call.kind === 'surface-receive') {
        await panel.server.receive(call.viewer, call.up as never, call.invoker as never)
      } else {
        await panel.server.reopen(call.viewer, call.args as never)
      }
    },
    surfaceLeave: (_extension, _panel, viewer) => panel.server.unsubscribe(viewer),
  }
  hub = createSurfacePanelHub({ workers: () => port })
  const lifecycle = {
    devFolders: async () => [{ path: '/dev/notes', moduleId: MODULE_ID }],
    installed: async () => ({
      modules: [
        {
          manifest: { id: MODULE_ID },
          approval: { state: 'approved' },
          extension: {
            contributes: { panels: [{ id: 'notes', title: 'Notes', icon: 'check', ui: 'surface' }], doors: [] },
          },
        },
      ],
    }),
    list: () => [{ id: MODULE_ID, enabled: true }],
  } as unknown as ModuleLifecycle
  const tool = createExtensionDevPanelTool({
    backend: () => ({
      lifecycle: () => lifecycle,
      callModuleMethod: async () => {
        throw new Error('not used')
      },
      runHook: async () => undefined,
      emit: () => undefined,
      surfaces: () => hub!,
    }),
    ...(waits ? { waits } : {}),
  })
  const call = async (args: Record<string, unknown>, context?: McpConnectionContext): Promise<Answer> =>
    answerOf(await tool.handler(args, context))
  return { call }
}

type Answer = { isError: boolean; data: Record<string, any> }
const answerOf = (result: McpToolResult): Answer => ({
  isError: result.isError === true,
  data: (result.structuredContent ?? {}) as Record<string, any>,
})

test('a long text typed into a box that tells the worker of every change reaches the worker whole', async () => {
  const { call } = harness()
  // Longer than the actions that the hub lets wait for one viewer, so the typing has to wait for the panel.
  const text = 'The quick brown fox jumps over the lazy dog. '.repeat(4).trim()
  assert.ok(text.length > 64 * 2)
  const answer = await call({
    moduleId: MODULE_ID,
    steps: [{ action: 'type', target: { label: 'Note' }, text }],
  })
  assert.equal(answer.isError, false, JSON.stringify(answer.data))
  assert.deepEqual(answer.data.errors, [])
  assert.equal(answer.data.stepsDone, 1)
  // The worker heard the last change, which holds the whole text, and wrote it under the box.
  const outline = answer.data.outline as string[]
  assert.ok(
    outline.some((line) => line.trim().startsWith('Text') && line.includes(JSON.stringify(text))),
    outline.join('\n'),
  )
}, 60_000)

/** A paired device that may drive the chats, as the gateway reads it from its grant for one call. */
const phone: ExtensionInvoker = {
  principal: studioGrantPrincipal({ owner: false, scopes: tailnetDeviceStudioScopes(['conversation:operate']) }),
  permissionCeiling: 'bypass',
  label: 'the device "phone"',
}
const fromPhone: McpConnectionContext = {
  metadata: { kind: 'remote-tailnet', deviceId: 'dev-1', deviceName: 'phone', verified: true },
}

/** The panel's view of who typed: the line that the worker wrote under the box. */
const typedBy = (answer: Answer): string | undefined =>
  (answer.data.outline as string[]).find((line) => line.includes('"owner"') || line.includes('"tailnet:'))

test('a paired device views a development panel by its key, as itself, and is refused a folder’s path', async () => {
  const { call } = harness()
  const steps = [{ action: 'type', target: { label: 'Note' }, text: 'hi' }]
  const asPhone = await runAsInvoker(phone, () => call({ moduleId: MODULE_ID, steps }, fromPhone))
  assert.equal(asPhone.isError, false, JSON.stringify(asPhone.data))
  assert.deepEqual(asPhone.data.refusals, [], 'its grant lets it change the panel')
  // The panel hears the device by its own client id, the one its Studio connection has, and never a shared one.
  assert.match(typedBy(asPhone) ?? '', /"tailnet:dev-1"/u, (asPhone.data.outline as string[]).join('\n'))

  // The person's own agent is the owner, as the person's own windows are.
  const asOwner = await call({ moduleId: MODULE_ID, steps })
  assert.match(typedBy(asOwner) ?? '', /"owner"/u, (asOwner.data.outline as string[]).join('\n'))

  // A folder's path is this machine's: a device names the extension by its key instead.
  const byPath = await runAsInvoker(phone, () => call({ path: '/dev/notes' }, fromPhone))
  assert.equal(byPath.isError, true)
  assert.equal(byPath.data.error.code, 'not_permitted')
}, 60_000)

test('a caller whose client BuildDog cannot name is refused, rather than given an id that others share', async () => {
  const { call } = harness()
  const nameless = await runAsInvoker({ ...phone, label: 'someone' }, () =>
    call({ moduleId: MODULE_ID }, { metadata: { kind: 'external-local' } }),
  )
  assert.equal(nameless.isError, true)
  assert.equal(nameless.data.error.code, 'not_permitted')
})

test('the outline cuts each text and prop, and stops at a bound in characters as well as in components', () => {
  const long = 'x'.repeat(5_000)
  const [line] = outlinePanel({ type: 'Text', props: { label: long }, children: [long] })
  assert.ok(line!.length < 500, `one line stays short: ${line!.length} characters`)
  assert.ok(line!.includes(`"${'x'.repeat(200)}…"`), line)

  // Few components, each as long as a line gets: the characters run out before the components do.
  const wide = {
    type: 'Stack',
    props: {},
    children: Array.from({ length: 300 }, (_, at) => ({
      type: 'Text',
      key: `t${at}`,
      props: { label: long, title: long, description: long },
      children: [long],
    })),
  }
  const outline = outlinePanel(wide)
  assert.ok(outline.length < 300, `${outline.length} lines`)
  assert.ok(outline.join('\n').length <= 33_000, `${outline.join('\n').length} characters`)
  assert.match(outline.at(-1)!, /the rest is left out/u)
  // A character past U+FFFF is never cut in half.
  const [emoji] = outlinePanel({ type: 'Text', props: {}, children: [`${'a'.repeat(199)}\u{1F600}`.repeat(2)] })
  assert.ok(!/[\uD800-\uDBFF]…/u.test(emoji!), emoji)
})

test('the refusals, errors, warnings and openings are listed up to a bound each, with a count of the rest', () => {
  const many = Array.from({ length: 45 }, (_, at) => `refusal ${at}`)
  const { lists, leftOut } = boundedLists({ refusals: many, errors: ['e'.repeat(2_000)], warnings: [], opened: [] })
  assert.equal(lists.refusals.length, 20)
  assert.equal(lists.refusals[0], 'refusal 0')
  assert.deepEqual(leftOut, { refusals: 25 })
  assert.ok(lists.errors[0]!.length <= 501)
})

test('a panel that never goes quiet is drawn as it is, with a warning, and its steps wait only for their answers', async () => {
  const panel = definePanel<{ tick: number }>({
    id: 'notes',
    layout: Stack({
      children: [
        Text({ text: bind('/tick') }),
        Input({ label: 'Note', value: bind('/view/note'), onChange: action('note.change') }),
        Text({ text: bind('/view/heard') }),
      ],
    }),
    load: () => ({ tick: 0 }),
    view: () => ({ note: '', heard: '' }),
    actions: {
      'note.change': ({ context, view }) => view.write('/view/heard', String(context.$event ?? '')),
    },
  })
  // The panel changes its model more often than the viewer's moment of quiet, for as long as the test runs.
  const ticking = setInterval(() => panel.model(null).update((model) => void (model.tick += 1)), 20)
  try {
    const { call } = harness(panel, { firstDrawMs: 5_000, stepAnswerMs: 1_000 })
    const started = Date.now()
    const answer = await call({
      moduleId: MODULE_ID,
      steps: [
        { action: 'type', target: { label: 'Note' }, text: 'a' },
        { action: 'type', target: { label: 'Note' }, text: 'b' },
        { action: 'type', target: { label: 'Note' }, text: 'c' },
      ],
    })
    const took = Date.now() - started
    assert.equal(answer.isError, false, JSON.stringify(answer.data))
    assert.equal(answer.data.stepsDone, 3)
    assert.ok(
      (answer.data.warnings as string[]).some((warning) => warning.includes('never went quiet')),
      JSON.stringify(answer.data.warnings),
    )
    const outline = answer.data.outline as string[]
    assert.ok(
      outline.some((line) => line.trim().startsWith('Text') && line.includes('"c"')),
      outline.join('\n'),
    )
    // One wait for the quiet that never comes, and then each step only as long as the panel takes to answer it.
    assert.ok(took < 3_000, `the call took ${took} ms`)
  } finally {
    clearInterval(ticking)
  }
}, 30_000)

test('a panel that sends nothing is unavailable', async () => {
  const silent = definePanel({ id: 'notes', layout: Stack({ children: [Text({ text: 'never sent' })] }) })
  // The worker never answers the subscribe, as a worker that hangs in its panel's load.
  silent.server.subscribe = () => new Promise<void>(() => undefined)
  const { call } = harness(silent, { firstDrawMs: 300 })
  const answer = await call({ moduleId: MODULE_ID })
  assert.equal(answer.isError, true)
  assert.equal(answer.data.error.code, 'panel_unavailable')
})

test('the surface reader is loaded once, and a load that failed is tried again on the next call', async () => {
  let loads = 0
  const load = loadOnce(async () => {
    loads += 1
    if (loads === 1) throw new Error('the disk was busy')
    return 'the reader'
  })
  await assert.rejects(load(), /the disk was busy/u)
  assert.equal(await load(), 'the reader')
  assert.equal(await load(), 'the reader')
  assert.equal(loads, 2, 'a load that worked is kept')
})
