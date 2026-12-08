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
import { createExtensionDevPanelTool } from './surface-check-tools'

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
function harness(panel: SurfacePanel = notesPanel()) {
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
          extension: { contributes: { panels: [{ id: 'notes', title: 'Notes', icon: 'check', ui: 'surface' }] } },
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
