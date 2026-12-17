import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import { createMcpDispatcher } from '../../../main/automation/mcp-dispatch'
import { createStudioGatewayTools } from '../../../main/automation/studio-gateway-tools'
import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import { hiddenPageError } from '../../../../packages/extension-sdk/src/hidden-pages'
import { startWorkerHarness, until, type WorkerHarness } from '../../../../tests/extension-workers'
import type { HiddenPageCallRequest, HiddenPagesPort } from '../hidden-pages/hidden-pages'

// `studio.hiddenPage(id).call` from a worker in its own process: the worker is
// told whether pages run here, its call reaches the server's pages with the
// extension's own id stamped on it, the page's answer or refusal comes back,
// and a tool that answers with an image reaches the agent as one.

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

const WORKER = `
exports.activate = (studio) => studio.registerMcpTools([{
  name: 'sketch_measure',
  description: 'from code',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  handler: async (args) => {
    if (!studio.supports('hiddenPages')) return { content: [{ type: 'text', text: 'no pages here' }], isError: true }
    try {
      const measured = await studio.hiddenPage('measure').call('measure', { text: args.text }, { timeoutMs: 2000 })
      return { content: [
        { type: 'text', text: JSON.stringify(measured) },
        { type: 'image', data: measured.png, mimeType: 'image/png' },
      ] }
    } catch (error) {
      return { content: [{ type: 'text', text: error.code + ': ' + error.message }], isError: true }
    }
  },
}])
`

const PAGE = `export function mount(root, studio) { studio.serve({ measure: async ({ text }) => ({ width: text.length }) }) }\n`

function sketchExtension() {
  return {
    id: 'sketch',
    main: WORKER,
    permissions: ['tools:contribute'],
    mcpTools: [
      {
        name: 'sketch_measure',
        description: 'Measure a text.',
        access: 'read' as const,
        inputSchema: {
          type: 'object',
          properties: { text: { type: 'string' } },
          required: ['text'],
          additionalProperties: false,
        },
      },
    ],
    hiddenPages: [{ id: 'measure', entry: 'dist/measure.js' }],
    sources: { 'dist/measure.js': PAGE },
  }
}

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

function gateway(current: WorkerHarness) {
  const tools = createStudioGatewayTools({
    appTools: [],
    resolveModuleTools: () => current.load.kernel.mcpToolRegistrations(),
    isModuleEnabled: () => true,
    callerInvoker: () => ownerInvoker('auto', 'the agent'),
  })
  const dispatcher = createMcpDispatcher({
    serverName: 'test',
    serverVersion: '0.0.0-test',
    resolveTools: () => tools(),
  })
  const context = { metadata: { kind: 'external-local' as const } }
  return async (name: string, args: Record<string, unknown>) => {
    const outcome = await dispatcher.dispatch('tools/call', { name, arguments: args }, context)
    assert.equal(outcome.kind, 'result', JSON.stringify(outcome))
    return (outcome as unknown as { value: { content: unknown[]; isError?: boolean } }).value
  }
}

/** Pages that answer as the page above would, and remember what they were asked. */
function fakePages(answer: (request: HiddenPageCallRequest) => unknown): HiddenPagesPort & {
  calls: HiddenPageCallRequest[]
  stops: string[]
} {
  const calls: HiddenPageCallRequest[] = []
  const stops: string[] = []
  return {
    calls,
    stops,
    available: () => true,
    call: async (request) => {
      calls.push(request)
      return answer(request)
    },
    stop: (extensionId) => void stops.push(extensionId),
  }
}

test('a worker’s call reaches its page, and its tool answers with an image', async () => {
  const pages = fakePages((request) => ({ width: String((request.params as { text: string }).text).length, png: PNG }))
  harness = startWorkerHarness([sketchExtension()], {}, {}, { hiddenPages: pages })
  const result = await gateway(harness)('sketch_measure', { text: 'hello' })
  assert.equal(result.isError, undefined, JSON.stringify(result))
  assert.deepEqual(result.content, [
    { type: 'text', text: JSON.stringify({ width: 5, png: PNG }) },
    { type: 'image', data: PNG, mimeType: 'image/png' },
  ])
  assert.deepEqual(pages.calls, [
    {
      extensionId: 'local.sketch',
      pageId: 'measure',
      method: 'measure',
      params: { text: 'hello' },
      timeoutMs: 2000,
    },
  ])
})

test('a page’s refusal reaches the worker with its code', async () => {
  const pages = fakePages(() => {
    throw hiddenPageError('unknown_method', 'The hidden page "measure" serves no method "measure".')
  })
  harness = startWorkerHarness([sketchExtension()], {}, {}, { hiddenPages: pages })
  const result = await gateway(harness)('sketch_measure', { text: 'hello' })
  assert.equal(result.isError, true)
  assert.deepEqual(result.content, [
    { type: 'text', text: 'unknown_method: The hidden page "measure" serves no method "measure".' },
  ])
})

test('with no pages wired, the worker is told that it has none', async () => {
  harness = startWorkerHarness([sketchExtension()])
  const result = await gateway(harness)('sketch_measure', { text: 'hello' })
  assert.deepEqual(result.content, [{ type: 'text', text: 'no pages here' }])
})

test('a worker that stops, idle or revoked, stops its extension’s pages', async () => {
  const pages = fakePages(() => ({ width: 1, png: PNG }))
  harness = startWorkerHarness(
    [sketchExtension()],
    { workerStopped: (id) => pages.stop(id) },
    {},
    { hiddenPages: pages },
  )
  const measure = gateway(harness)
  await measure('sketch_measure', { text: 'a' })
  await harness.workers.reapIdle(Date.now() + 24 * 60 * 60 * 1000)
  await until(() => pages.stops.length === 1, 5000, 'the pages to stop when the worker went idle')
  await measure('sketch_measure', { text: 'a' })
  harness.revoke('local.sketch')
  await until(() => pages.stops.length === 2, 5000, 'the pages to stop when the extension was revoked')
  assert.deepEqual(pages.stops, ['local.sketch', 'local.sketch'])
})
