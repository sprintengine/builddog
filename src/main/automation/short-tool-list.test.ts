// The short list of tools, through the dispatcher that both transports use, and
// over the real socket: what is listed, what a search adds, and that nothing the
// caller may not see is ever named, found or listed.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { toolError, type McpConnectionContext, type McpToolRegistration } from '../../shared/modules/mcp-tools'
import { desktopToolParts } from './gateway-tools-parity.test-helper'
import { createMcpDispatcher, type McpDispatchGate, type McpToolCallEvent } from './mcp-dispatch'
import { createMcpSocketServer } from './mcp-socket-server'

const CORE = ['subagent.start', 'subagent.status', 'subagent.resume', 'subagent.cancel', 'surface.show', 'surface.ask']

const tool = (name: string, description = `Does ${name}.`): McpToolRegistration => ({
  name,
  description,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  handler: async () => ({ content: [{ type: 'text', text: `ran ${name}` }] }),
})
const TOOLS = [
  ...CORE.map((name) => tool(name)),
  tool('schedule.list', 'Lists the agents that run at set times.'),
  tool('schedule.create'),
  tool('tailnet.status', 'Lists the other machines.'),
]

type Listed = Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>

async function connection(options: { short?: boolean; gate?: McpDispatchGate } = {}) {
  const events: McpToolCallEvent[] = []
  const gateway = createMcpDispatcher({
    serverName: 't',
    serverVersion: '0',
    resolveTools: () => TOOLS,
    onToolCall: (event) => events.push(event),
  })
  const context: McpConnectionContext = { metadata: { kind: 'external-local' } }
  await gateway.dispatch(
    'builddog/connect',
    { agentId: 'a', workspaceId: 'w', ...(options.short === false ? {} : { shortToolList: true }) },
    context,
  )
  const list = async (): Promise<Listed> => {
    const outcome = await gateway.dispatch('tools/list', {}, context, options.gate)
    return outcome.kind === 'result' ? (outcome.value.tools as Listed) : []
  }
  return {
    events,
    list,
    names: async () => (await list()).map(({ name }) => name),
    // An agent that reads its list again as soon as it is told that it changed.
    call: async (name: string, args: Record<string, unknown> = {}) =>
      JSON.stringify(
        await gateway.dispatch('tools/call', { name, arguments: args }, context, options.gate, {
          requestId: 1,
          notify: (message) => {
            if (message.method === 'notifications/tools/list_changed') void list()
          },
        }),
      ),
  }
}

test('a connection with the short list is listed the core tools and a search that names the rest', async () => {
  const c = await connection()
  const listed = await c.list()
  assert.deepEqual(
    listed.map(({ name }) => name),
    [...CORE, 'tool_search'],
  )
  assert.match(listed.at(-1)!.description, /^schedule: list, create$/mu)
  assert.match(listed.at(-1)!.description, /^tailnet: status$/mu)
})

test('any other connection is listed every tool, and has no search', async () => {
  const c = await connection({ short: false })
  assert.deepEqual(
    await c.names(),
    TOOLS.map(({ name }) => name),
  )
  assert.match(await c.call('tool_search', { query: 'schedule' }), /Unknown tool/u)
})

test('what a search finds joins the list, and is then called and audited by its own name', async () => {
  const c = await connection()
  await c.list()
  assert.match(await c.call('tool_search', { query: 'schedule.list' }), /schedule\.list: Lists the agents/u)
  assert.deepEqual(await c.names(), [...CORE, 'schedule.list', 'tool_search'])
  assert.match(await c.call('schedule.list'), /ran schedule\.list/u)
  assert.deepEqual(
    c.events.map((event) => event.tool),
    ['schedule.list'],
  )
  // By words, and by the name as an agent spells it for itself.
  await c.call('tool_search', { query: 'run something at set times' })
  await c.call('tool_search', { query: 'schedule_create' })
  assert.deepEqual(await c.names(), [...CORE, 'schedule.list', 'schedule.create', 'tool_search'])
  assert.match(await c.call('tool_search', { query: 'zebra' }), /No tool matches/u)
})

test('a tool that the caller may not use is not named, found, listed or run', async () => {
  const c = await connection({
    gate: {
      filterTools: (tools) => tools.filter(({ name }) => !name.startsWith('tailnet.')),
      authorizeToolCall: (name) => (name.startsWith('tailnet.') ? toolError('refused', name) : null),
    },
  })
  assert.doesNotMatch(JSON.stringify(await c.list()), /tailnet|other machines/u)
  for (const query of ['tailnet.status', 'tailnet_status', 'other machines'])
    assert.doesNotMatch(await c.call('tool_search', { query }), /tailnet\.status:|Lists the other/u)
  assert.doesNotMatch(JSON.stringify(await c.list()), /tailnet|other machines/u)
  assert.match(await c.call('tailnet.status'), /refused/u)
})

test('over the socket, a search is answered after the agent has read its new list', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'se-short-'))
  const server = createMcpSocketServer({
    socketPath: join(dir, 's.sock'),
    serverName: 't',
    serverVersion: '0',
    resolveTools: () => TOOLS,
  })
  await server.start()
  const socket = connect(join(dir, 's.sock'))
  const send = (message: object) => socket.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  const seen: string[] = []
  try {
    const answered = new Promise<void>((resolve) => {
      let buffer = ''
      socket.on('data', (chunk) => {
        buffer += String(chunk)
        const lines = buffer.split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          const message = JSON.parse(line) as { id?: number; method?: string; result?: { tools?: Listed } }
          if (message.method) {
            seen.push('changed')
            send({ id: 3, method: 'tools/list' })
          } else if (message.id === 3)
            seen.push(`list ${message.result!.tools!.some((t) => t.name === 'schedule.list')}`)
          else if (message.id === 2) {
            seen.push('answer')
            resolve()
          }
        }
      })
    })
    const started = Date.now()
    send({ method: 'builddog/connect', params: { shortToolList: true } })
    send({ id: 1, method: 'tools/list' })
    send({ id: 2, method: 'tools/call', params: { name: 'tool_search', arguments: { query: 'schedule.list' } } })
    await answered
    assert.deepEqual(seen, ['changed', 'list true', 'answer'])
    assert.ok(Date.now() - started < 2_500, 'it did not wait out the agent')
  } finally {
    socket.destroy()
    await server.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the short list is a small part of our real one', async () => {
  const real = Object.values(desktopToolParts()).flat()
  const gateway = createMcpDispatcher({ serverName: 't', serverVersion: '0', resolveTools: () => real })
  const context: McpConnectionContext = { metadata: { kind: 'external-local' } }
  const size = async () => JSON.stringify(await gateway.dispatch('tools/list', {}, context)).length
  const whole = await size()
  await gateway.dispatch('builddog/connect', { shortToolList: true }, context)
  assert.ok((await size()) * 6 < whole, 'the list has grown: check what is always listed')
})
