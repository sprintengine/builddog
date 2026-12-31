import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { StudioAgentSurfacePush } from '../../../packages/studio-protocol/src/public'
import type { McpConnectionContext, McpToolRegistration } from '../../shared/modules/mcp-tools'
import { testDatabaseAt } from '../../../tests/studio-database'
import { createSecretMask, type SecretMask } from '../agent-secrets/secret-mask'
import { runGatewayCall } from '../tools/client-tool-gateway'
import { surfaceSnapshotMessages } from './agent-surface-check'
import { createAgentSurfaceTools } from './agent-surface-tools'
import { createAgentSurfaces, parseMovedSurfaces, type AgentSurfaceInvoker } from './agent-surfaces'

// The surfaces that a chat's agent draws in its chat: shown, asked with and
// answered, changed and closed, kept beside the chat, and pressed only by a
// client whose grant drives the chat.

const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }
const AGENT: McpConnectionContext = { metadata: { kind: 'studio-agent', ...CHAT } }

const COMPONENTS = [
  { id: 'root', component: 'Stack', children: ['title', 'go', 'stop'] },
  { id: 'title', component: 'Text', text: 'Deploy to staging?' },
  {
    id: 'go',
    component: 'Button',
    text: 'Deploy',
    onPress: { event: { name: 'deploy', context: { env: { '@path': '/env' } } } },
  },
  { id: 'stop', component: 'Button', text: 'Not now', onPress: { event: { name: 'cancel' } } },
]

function fixture(dataDir = mkdtempSync(join(tmpdir(), 'agent-surfaces-')), mask?: SecretMask) {
  const delivered: Array<{ text: string; source: string; shown?: string }> = []
  const withdrawn: Array<{ id: string; text: string }> = []
  let running = false
  const surfaces = createAgentSurfaces({
    database: testDatabaseAt(dataDir),
    deliver: (_chat, text, source, shown) => {
      delivered.push({ text, source, ...(shown === undefined ? {} : { shown }) })
      return { ok: true, id: `held-${delivered.length}` }
    },
    withdraw: (id, text) => withdrawn.push({ id, text }),
    turnRunning: () => running,
    ...(mask ? { mask } : {}),
  })
  const tools = new Map(createAgentSurfaceTools({ surfaces }).map((tool) => [tool.name, tool]))
  // A refusal's code and message are read beside the rest of what a call answers.
  const call = async (name: string, args: Record<string, unknown>, context: McpConnectionContext = AGENT) => {
    const answer = (await (tools.get(name) as McpToolRegistration).handler(args, context)).structuredContent as Record<
      string,
      unknown
    >
    return { ...answer, ...(answer.error as Record<string, unknown> | undefined) }
  }
  return { dataDir, surfaces, delivered, withdrawn, call, setRunning: (value: boolean) => (running = value) }
}

/** A client that follows a surface, with what it was pushed and a way to press. */
function follow(
  f: ReturnType<typeof fixture>,
  surfaceId: string,
  invoker: AgentSurfaceInvoker | null = { name: null, mayAnswer: true },
  connectionId = 'c1',
  chat = CHAT,
) {
  const pushed: StudioAgentSurfacePush[] = []
  const opened = f.surfaces.open({
    connectionId,
    chat,
    surfaceId,
    invoker: () => invoker,
    push: (p) => pushed.push(p),
  })
  assert.ok(opened.ok)
  let edit = 0
  const viewer = () => {
    const down = pushed.find((p) => p.type === 'down')
    return down && down.type === 'down' ? down.viewer : ''
  }
  return {
    pushed,
    state: () => [...pushed].reverse().find((p) => p.type === 'state'),
    refusals: () => pushed.flatMap((p) => (p.type === 'down' && p.down.refused ? [p.down.refused] : [])),
    press: (sourceComponentId: string, name: string, context: Record<string, unknown> = {}) => {
      edit += 1
      f.surfaces.act(connectionId, viewer(), {
        surface: surfaceId,
        edit,
        revision: 1,
        message: { version: '1.0', action: { name, surfaceId, sourceComponentId, timestamp: '', context } },
      })
    },
    close: () => opened.ok && opened.close(),
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
async function until(ready: () => unknown): Promise<void> {
  for (let tries = 0; !ready(); tries += 1) {
    assert.ok(tries < 400, 'waited too long')
    await tick()
  }
}

test('a shown surface is drawn for a client that follows it, and each press reaches the agent as its next message', async () => {
  const f = fixture()
  const shown = await f.call('surface.show', { surfaceId: 'plan', components: COMPONENTS, data: { env: 'staging' } })
  assert.equal(shown.ok, true)
  const client = follow(f, 'plan')
  await tick()
  await f.surfaces.settled()
  const downs = client.pushed.filter((p) => p.type === 'down')
  assert.equal(downs.length, 2, 'the snapshot is two envelopes: the surface with its data, then its components')
  assert.deepEqual(client.state(), { type: 'state', state: 'open', mode: 'show' })

  f.setRunning(true)
  client.press('go', 'deploy', { env: 'staging' })
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0]!.text, /Deploy/u)
  assert.deepEqual(JSON.parse(f.delivered[0]!.text.split('\n').at(-1)!), {
    surfaceId: 'plan',
    action: 'deploy',
    context: { env: 'staging' },
  })
  const state = client.state()
  assert.ok(state?.type === 'state' && state.state === 'open' && state.sent?.label === 'Deploy' && state.sent.waiting)
  // The same press again is a replay, and goes nowhere.
  f.surfaces.act('c1', (client.pushed[0] as { viewer: string }).viewer, {
    surface: 'plan',
    edit: 1,
    revision: 1,
    message: {
      version: '1.0',
      action: { name: 'deploy', surfaceId: 'plan', sourceComponentId: 'go', timestamp: '', context: {} },
    },
  })
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 1)
})

test('an ask waits for the first press, which answers it, and the surface takes no more', async () => {
  const f = fixture()
  // The client follows the surface as soon as the call is in the chat, before the surface is checked.
  const client = follow(f, 'ship')
  const asking = f.call('surface.ask', { surfaceId: 'ship', components: COMPONENTS, data: { env: 'prod' } })
  await until(() => client.state())
  assert.equal(client.pushed[0]?.type, 'unavailable')
  await tick()
  client.press('go', 'deploy', { env: 'prod' })
  const answered = await asking
  assert.equal(answered.answered, true)
  assert.equal(answered.action, 'deploy')
  assert.deepEqual(answered.context, { env: 'prod' })
  assert.equal(answered.pressed, 'Deploy')
  assert.equal(f.delivered.length, 0, 'the waiting call took the answer')
  const state = client.state()
  assert.ok(state?.type === 'state' && state.state === 'answered' && state.choice.label === 'Deploy')

  client.press('stop', 'cancel')
  await f.surfaces.settled()
  assert.equal(client.refusals().length, 1)
  // Asked again, the call answers at once with the choice it kept.
  const again = await f.call('surface.ask', { surfaceId: 'ship' })
  assert.equal(again.action, 'deploy')
})

test('an answer that comes after the agent stopped waiting reaches it as its next message', async () => {
  const f = fixture()
  const waited = await f.call('surface.ask', { surfaceId: 'later', components: COMPONENTS, waitSeconds: 1 })
  assert.equal(waited.answered, false)
  const client = follow(f, 'later')
  await tick()
  await f.surfaces.settled()
  client.press('stop', 'cancel')
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0]!.text, /"action":"cancel"/u)
})

test('a client whose grant does not drive the chat sees the surface and cannot answer it', async () => {
  const f = fixture()
  await f.call('surface.show', { surfaceId: 'look', components: COMPONENTS })
  const reader = follow(f, 'look', { name: 'a phone', mayAnswer: false })
  await tick()
  await f.surfaces.settled()
  assert.equal(reader.pushed.filter((p) => p.type === 'down').length, 2)
  reader.press('go', 'deploy')
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 0)
  assert.equal(reader.refusals().length, 1)
  // A press from another connection is not this viewer's, and is dropped.
  f.surfaces.act('c2', (reader.pushed[0] as { viewer: string }).viewer, {
    surface: 'look',
    edit: 5,
    revision: 1,
    message: {
      version: '1.0',
      action: { name: 'deploy', surfaceId: 'look', sourceComponentId: 'go', timestamp: '', context: {} },
    },
  })
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 0)
})

test('a change is checked as a whole and reaches every client; a closed surface takes no presses', async () => {
  const f = fixture()
  await f.call('surface.show', { surfaceId: 'live', components: COMPONENTS, data: { env: 'a' } })
  const client = follow(f, 'live')
  await tick()
  await f.surfaces.settled()

  const bad = await f.call('surface.update', {
    surfaceId: 'live',
    components: [{ id: 'title', component: 'Text', txt: 'x' }],
  })
  assert.equal(bad.code, 'invalid_surface')
  assert.match(String(bad.message), /Text takes: .*text/u, 'the error names the props that the component takes')

  const updated = await f.call('surface.update', { surfaceId: 'live', patches: [{ path: '/env', value: 'b' }] })
  assert.equal(updated.ok, true)
  const last = [...client.pushed].reverse().find((p) => p.type === 'down')
  assert.ok(last?.type === 'down' && last.down.revision === 2)
  assert.deepEqual(last.down.messages, [
    { version: '1.0', updateDataModel: { surfaceId: 'live', path: '/env', value: 'b' } },
  ])

  await f.call('surface.close', { surfaceId: 'live' })
  assert.deepEqual(client.state(), { type: 'state', state: 'closed' })
  client.press('go', 'deploy')
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 0)
})

test('a surface is kept beside the chat: a server that starts again draws the same one', async () => {
  const f = fixture()
  await f.call('surface.show', { surfaceId: 'kept', components: COMPONENTS, data: { env: 'x' } })
  await f.call('surface.update', { surfaceId: 'kept', data: { env: 'y' } })
  await f.surfaces.settled()
  const again = fixture(f.dataDir)
  const client = follow(again, 'kept')
  await until(() => client.pushed.length > 0)
  await again.surfaces.settled()
  assert.notEqual(client.pushed[0]?.type, 'unavailable', JSON.stringify(client.pushed[0]))
  const created = client.pushed.find((p) => p.type === 'down')
  assert.ok(created?.type === 'down')
  assert.deepEqual((created.down.messages?.[0] as { createSurface: { dataModel: unknown } }).createSurface.dataModel, {
    env: 'y',
  })
  const taken = await again.call('surface.show', { surfaceId: 'kept', components: COMPONENTS })
  assert.equal(taken.code, 'already_shown')
})

test('surface.check describes components and says what would refuse a surface, and only an agent may draw', async () => {
  const f = fixture()
  const described = await f.call('surface.check', { describe: ['Button', 'Nope'] })
  assert.ok((described.components as Record<string, string[]>).Button!.some((line) => line.startsWith('onPress')))
  assert.equal((described.unknown as string[]).length, 1)
  const unknown = await f.call('surface.check', { components: [{ id: 'root', component: 'Buton' }] })
  assert.equal(unknown.code, 'invalid_surface')
  assert.match(String(unknown.message), /The catalogue has: .*Button/u)
  const fine = await f.call('surface.check', { components: COMPONENTS })
  assert.equal(fine.ok, true)
  assert.ok((fine.outline as string[]).length > 0)

  const notAgent = await f.call(
    'surface.show',
    { surfaceId: 'x', components: COMPONENTS },
    { metadata: { kind: 'external-local' } },
  )
  assert.equal(notAgent.code, 'not_an_agent')
})

test('a surface names the oldest catalogue that has its components and their props, so a client that is not updated still draws it', () => {
  const [made] = surfaceSnapshotMessages({ surfaceId: 's', components: COMPONENTS, data: {} })
  assert.equal((made.createSurface as { catalogId: string }).catalogId, 'builddog/catalog/8')
  const named = (component: Record<string, unknown>) => {
    const [message] = surfaceSnapshotMessages({ surfaceId: 's', components: [{ id: 'root', ...component }], data: {} })
    return (message.createSurface as { catalogId: string }).catalogId
  }
  for (const newer of [
    { component: 'SecretField' },
    { component: 'Board', label: 'Work', layout: 'list' },
    { component: 'Board', label: 'Work', layout: { '@path': '/layout' } },
    { component: 'Lane', title: 'To do', defaultOpen: false },
    { component: 'Drawer', title: 'One', placement: 'beside' },
  ])
    assert.equal(named(newer), 'builddog/catalog/9', JSON.stringify(newer))
  for (const older of [
    { component: 'Board', label: 'Work' },
    { component: 'Lane', title: 'To do' },
    { component: 'Drawer', title: 'One' },
  ])
    assert.equal(named(older), 'builddog/catalog/8', JSON.stringify(older))
})

test('no surface asks for a password: each way of drawing one is refused and names secret.ask', async () => {
  const f = fixture()
  const withField = (field: Record<string, unknown>) => ({
    surfaceId: 'login',
    components: [
      { id: 'root', component: 'Stack', children: ['field'] },
      { id: 'field', ...field },
    ],
    data: { kind: 'text' },
  })
  const wanted: Record<string, unknown>[] = [
    { component: 'Input', label: 'Password', type: 'password' },
    { component: 'Input', label: 'Password', type: { '@path': '/kind' } },
    { component: 'SecretField', name: 'k', label: 'Key', sites: ['https://api.example.com'] },
  ]
  for (const tool of ['surface.show', 'surface.ask', 'surface.check'])
    for (const field of wanted)
      assert.match(JSON.stringify(await f.call(tool, withField(field))), /secret\.ask/u, `${tool} ${field.component}`)
  assert.equal((await f.call('surface.show', withField({ component: 'Input', label: 'Name', type: 'text' }))).ok, true)
  const update = { surfaceId: 'login', components: [{ id: 'field', ...wanted[0] }] }
  assert.match(JSON.stringify(await f.call('surface.update', update)), /secret\.ask/u)
})

test('an answer held for the agent is taken back when it asks again and takes it, so it hears the answer once', async () => {
  const f = fixture()
  const waited = await f.call('surface.ask', { surfaceId: 'once', components: COMPONENTS, waitSeconds: 1 })
  assert.equal(waited.answered, false)
  const client = follow(f, 'once')
  await until(() => client.state())
  client.press('go', 'deploy', { env: 'prod' })
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 1, 'with no call waiting, the answer is held as the next message')
  const again = await f.call('surface.ask', { surfaceId: 'once' })
  assert.equal(again.action, 'deploy')
  assert.deepEqual(f.withdrawn, [{ id: 'held-1', text: f.delivered[0]!.text }])
  // Taken back once: asking a third time takes back nothing more.
  await f.call('surface.ask', { surfaceId: 'once' })
  assert.equal(f.withdrawn.length, 1)
})

test('a press after the agent gave the call up reaches it as its next message', async () => {
  const f = fixture()
  const cancelled = new AbortController()
  const asking = runGatewayCall({ signal: cancelled.signal, heldForMs: 600_000 }, () =>
    f.call('surface.ask', { surfaceId: 'late', components: COMPONENTS }),
  )
  const client = follow(f, 'late')
  await until(() => client.state())
  await tick()
  cancelled.abort()
  assert.equal((await asking).answered, false)
  client.press('go', 'deploy', { env: 'prod' })
  await f.surfaces.settled()
  assert.equal(f.delivered.length, 1, 'no call waits any more, so the press is not given to one')
  assert.match(f.delivered[0]!.text, /"action":"deploy"/u)
})

test('a surface goes to another machine with the person’s answer, and without this machine’s secrets', async () => {
  const f = fixture()
  await f.surfaces.show(CHAT, { surfaceId: 'pick', components: COMPONENTS, data: { env: 'madeUpKey123' }, mode: 'ask' })
  const viewer = follow(f, 'pick')
  await until(() => viewer.state() !== undefined)
  viewer.press('go', 'deploy', { env: 'staging' })
  await until(() => {
    const state = viewer.state()
    return state?.type === 'state' && state.state === 'answered'
  })
  await f.surfaces.settled()

  const mask = { deep: <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll('madeUpKey123', '[redacted]')) }
  const sender = createAgentSurfaces({ database: testDatabaseAt(f.dataDir), deliver: () => ({ ok: true }), mask })
  const { packed, missing } = await sender.pack(CHAT)
  assert.deepEqual(missing, [])
  assert.ok(!JSON.stringify(packed).includes('madeUpKey123'))

  const there = fixture()
  const moved = parseMovedSurfaces(JSON.parse(JSON.stringify(packed)))
  await there.surfaces.unpack(CHAT, moved)
  const waited = await there.surfaces.wait(CHAT, 'pick', 0)
  assert.ok('kind' in waited && waited.kind === 'answered')
  assert.equal(waited.choice.label, 'Deploy')
  assert.deepEqual(waited.choice.context, { env: 'staging' })
  assert.deepEqual((await there.surfaces.pack({ workspaceId: 'ws-1', agentId: 'agent-10' })).packed, [])
})

test('a deleted chat’s surfaces go with it, for whoever follows or waits on one, and no other chat’s do', async () => {
  const f = fixture()
  const other = { workspaceId: 'ws-1', agentId: 'agent-10' }
  for (const chat of [CHAT, other])
    await f.surfaces.show(chat, { surfaceId: 'pick', components: COMPONENTS, data: { env: 'prod' }, mode: 'ask' })
  const viewer = follow(f, 'pick')
  await until(() => viewer.state())
  const waiting = f.surfaces.wait(CHAT, 'pick', 60_000)
  await tick()

  await f.surfaces.remove(CHAT)
  assert.deepEqual(await waiting, { kind: 'closed' })
  assert.equal(viewer.pushed.at(-1)?.type, 'unavailable')
  viewer.press('go', 'deploy')
  await f.surfaces.settled()
  assert.deepEqual(f.delivered, [])
  for (const surfaces of [f.surfaces, fixture(f.dataDir).surfaces]) {
    assert.deepEqual((await surfaces.pack(CHAT)).packed, [])
    assert.equal((await surfaces.pack(other)).packed.length, 1)
  }
})

const SECRET = 'madeUpKey1234567890abcdef'
/** Everything that the surfaces keep in the database, as text. */
const keptIn = async (dataDir: string) =>
  JSON.stringify(await testDatabaseAt(dataDir).all('SELECT * FROM agent_surfaces', []))

test('a saved secret is in no surface that is kept or shown, and its agent still gets the answer that holds one', async () => {
  const mask = createSecretMask()
  mask.add(SECRET)
  const f = fixture(undefined, mask)
  const components = [...COMPONENTS.slice(0, 1), { id: 'title', component: 'Text', text: `Use ${SECRET}?` }]
  const drawn = [...components, ...COMPONENTS.slice(2)]
  assert.equal((await f.call('surface.show', { surfaceId: 'plan', components: drawn, data: { env: SECRET } })).ok, true)
  const shown = follow(f, 'plan')
  await until(() => shown.state())
  await f.surfaces.update(CHAT, 'plan', {
    components: [{ id: 'title', component: 'Text', text: `Now ${SECRET}` }],
    patches: [{ path: '/env', value: `new ${SECRET}` }],
  })
  await f.surfaces.update(CHAT, 'plan', { data: { env: SECRET } })
  shown.press('go', 'deploy', { env: SECRET })
  await f.surfaces.settled()
  assert.match(f.delivered[0]!.text, new RegExp(SECRET, 'u'))

  // One call that waits takes the answer, and a second reads it again.
  const asking = f.call('surface.ask', { surfaceId: 'pick', components: COMPONENTS })
  const asked = follow(f, 'pick')
  await until(() => asked.state())
  await tick()
  asked.press('go', 'deploy', { env: SECRET })
  assert.deepEqual((await asking).context, { env: SECRET })
  const again = await f.surfaces.wait(CHAT, 'pick', 0)
  assert.ok('kind' in again && again.kind === 'answered' && again.choice.context.env === SECRET)
  await f.surfaces.settled()

  assert.ok(shown.pushed.length > 4 && asked.state())
  assert.ok(!JSON.stringify([shown.pushed, asked.pushed]).includes(SECRET))
  const kept = await keptIn(f.dataDir)
  assert.match(kept, /deploy/u)
  assert.ok(!kept.includes(SECRET))
})

test('an answer with a secret that was held for the agent is not taken back once only its masked copy is left', async () => {
  const mask = createSecretMask()
  mask.add(SECRET)
  const f = fixture(undefined, mask)
  for (const [surfaceId, env] of [
    ['secret', SECRET],
    ['plain', 'prod'],
  ] as const) {
    await f.surfaces.show(CHAT, { surfaceId, components: COMPONENTS, data: {}, mode: 'ask' })
    const viewer = follow(f, surfaceId)
    await until(() => viewer.state())
    viewer.press('go', 'deploy', { env })
    await f.surfaces.settled()
  }
  assert.match(f.delivered[0]!.text, new RegExp(SECRET, 'u'))
  assert.ok(!(await keptIn(f.dataDir)).includes(SECRET))

  const restarted = fixture(f.dataDir, mask)
  const lost = await restarted.surfaces.wait(CHAT, 'secret', 0)
  assert.ok('ok' in lost && lost.code === 'answer_not_kept')
  const plain = await restarted.surfaces.wait(CHAT, 'plain', 0)
  assert.ok('kind' in plain && plain.kind === 'answered')
  assert.deepEqual(
    restarted.withdrawn.map(({ id }) => id),
    ['held-2'],
  )
  // The surfaces that still have the whole answer hand it over, and take the message back.
  const waited = await f.surfaces.wait(CHAT, 'secret', 0)
  assert.ok('kind' in waited && waited.kind === 'answered' && waited.choice.context.env === SECRET)
  assert.deepEqual(
    f.withdrawn.map(({ id }) => id),
    ['held-1'],
  )
})

test('a fork has its chat’s surfaces as they were by then, closed, with what was pressed', async () => {
  const f = fixture()
  const forked = { ...CHAT, agentId: 'fork' }
  const press = async (surfaceId: string) => {
    const viewer = follow(f, surfaceId)
    await until(() => viewer.state())
    viewer.press('go', 'deploy')
    await f.surfaces.settled()
  }
  for (const [surfaceId, mode] of [
    ['answered', 'ask'],
    ['pressed', 'show'],
    ['unanswered', 'ask'],
  ] as const)
    await f.surfaces.show(CHAT, { surfaceId, components: COMPONENTS, data: {}, mode })
  f.setRunning(true)
  await press('answered')
  await press('pressed')
  const at = Date.now()
  while (Date.now() === at) await tick()
  await press('unanswered')
  await f.surfaces.show(CHAT, { surfaceId: 'later', components: COMPONENTS, data: {}, mode: 'ask' })
  const sent = f.delivered.length

  await f.surfaces.fork(CHAT, forked, at)
  const there = async (surfaceId: string) => {
    const viewer = follow(f, surfaceId, undefined, surfaceId, forked)
    await until(() => viewer.pushed.length)
    await f.surfaces.settled()
    viewer.press('go', 'deploy')
    await f.surfaces.settled()
    return viewer
  }
  for (const surfaceId of ['answered', 'pressed']) {
    const state = (await there(surfaceId)).state()
    assert.ok(state?.type === 'state' && state.state === 'closed' && state.choice?.label === 'Deploy', surfaceId)
  }
  // It was answered in its own chat after the point that was forked at.
  const unanswered = await there('unanswered')
  assert.deepEqual(unanswered.state(), { type: 'state', state: 'closed' })
  assert.equal(unanswered.refusals().length, 1)
  assert.equal((await there('later')).pushed.at(-1)?.type, 'unavailable')
  assert.equal(f.delivered.length, sent, 'no press in the fork reaches an agent')
  // The chat that was forked goes on with its own.
  assert.equal((await f.surfaces.pack(CHAT)).packed.find((each) => each.surfaceId === 'later')?.state, 'open')
})

// Many of the values that a person saves for a server are plain settings, and are masked all the same.
const REGIONS = ['eu-west-1', 'us-east-1']
const regionButtons = {
  surfaceId: 'region',
  components: [
    { id: 'root', component: 'Stack', children: ['a', 'b', 'c', 'd', 'stop'] },
    ...REGIONS.map((region, index) => ({
      id: 'ab'[index],
      component: 'Button',
      text: region,
      onPress: { event: { name: 'use', context: { region, at: index } } },
    })),
    {
      id: 'c',
      component: 'Button',
      text: 'Last',
      onPress: { event: { name: 'use', context: { region: { '@path': '/last' } } } },
    },
    { id: 'd', component: 'Button', text: 'Named', onPress: { event: { name: 'eu-west-1' } } },
    { id: 'stop', component: 'Button', text: 'Not now', onPress: { event: { name: 'cancel' } } },
  ],
  data: { last: 'use eu-west-1 again' },
}
const HIDDEN = '[redacted]'
const [EU, US] = REGIONS

test.each([
  ['a', 'use', { region: HIDDEN, at: 0 }, 'use', { region: EU, at: 0 }],
  ['b', 'use', { region: HIDDEN, at: 1 }, 'use', { region: US, at: 1 }],
  ['c', 'use', { region: `use ${HIDDEN} again` }, 'use', { region: `use ${EU} again` }],
  ['d', HIDDEN, {}, EU, {}],
  ['stop', 'cancel', {}, 'cancel', {}],
])('a press on button %s gives the agent the value that it wrote there', async (id, name, sent, action, context) => {
  const mask = createSecretMask()
  for (const region of REGIONS) mask.add(region)
  const f = fixture(undefined, mask)
  const asking = f.call('surface.ask', regionButtons)
  const viewer = follow(f, 'region')
  await until(() => viewer.state())
  await tick()
  viewer.press(id, name, sent)
  const answered = await asking
  assert.deepEqual([answered.action, answered.context], [action, context])
  await f.surfaces.settled()
  const seen = JSON.stringify(viewer.pushed) + (await keptIn(f.dataDir))
  for (const region of REGIONS) assert.ok(!seen.includes(region))
})

test('a press that waits for its agent is kept and listed without the saved value in it', async () => {
  const mask = createSecretMask()
  mask.add(EU!)
  const f = fixture(undefined, mask)
  await f.surfaces.show(CHAT, { ...regionButtons, mode: 'show' })
  const viewer = follow(f, 'region')
  await until(() => viewer.state())
  viewer.press('a', 'use', { region: HIDDEN, at: 0 })
  viewer.press('stop', 'cancel')
  await f.surfaces.settled()
  assert.match(f.delivered[0]!.text, /"region":"eu-west-1"/u)
  assert.ok(f.delivered[0]!.shown && !f.delivered[0]!.shown.includes(EU!) && !f.delivered[0]!.shown.includes('{'))
  assert.equal(f.delivered[1]!.shown, undefined)
})

test('after a restart a press that needs a masked value is refused, and any other still answers', async () => {
  const mask = createSecretMask()
  mask.add(EU!)
  const before = fixture(undefined, mask)
  await before.surfaces.show(CHAT, { ...regionButtons, mode: 'ask' })
  // On another machine nothing is masked, and the masked copy is all that came.
  const elsewhere = fixture()
  await elsewhere.surfaces.unpack(
    CHAT,
    parseMovedSurfaces(JSON.parse(JSON.stringify((await before.surfaces.pack(CHAT)).packed))),
  )
  for (const f of [fixture(before.dataDir, mask), elsewhere]) {
    const viewer = follow(f, 'region')
    await until(() => viewer.state())
    viewer.press('a', 'use', { region: HIDDEN, at: 0 })
    viewer.press('d', HIDDEN)
    await f.surfaces.settled()
    assert.equal(viewer.refusals().length, 2)
    assert.equal(f.delivered.length, 0)
    viewer.press('b', 'use', { region: US, at: 1 })
    await f.surfaces.settled()
    assert.match(f.delivered[0]!.text, /"region":"us-east-1"/u)
  }
})

test('two values that look the same once masked are told apart by the button, or not answered at all', async () => {
  const mask = createSecretMask()
  for (const region of REGIONS) mask.add(region)
  const f = fixture(undefined, mask)
  const chosen = { region: { '@path': '/chosen' } }
  const send = { id: 'go', component: 'Button', text: 'Go', onPress: { event: { name: 'use', context: chosen } } }
  const root = { id: 'root', component: 'Stack', children: ['go'] }
  await f.surfaces.show(CHAT, {
    surfaceId: 'pick',
    components: [root, send],
    data: { chosen: EU!, other: US! },
    mode: 'ask',
  })
  const viewer = follow(f, 'pick')
  await until(() => viewer.state())
  viewer.press('go', 'use', { region: HIDDEN })
  await f.surfaces.settled()
  assert.equal(viewer.refusals().length, 1)
  assert.deepEqual(f.delivered, [])
})

test('words that look like the mask are left alone in a surface that has nothing masked', async () => {
  const mask = createSecretMask()
  mask.add(SECRET)
  const f = fixture(undefined, mask)
  await f.surfaces.show(CHAT, { surfaceId: 'plain', components: COMPONENTS, data: {}, mode: 'show' })
  const viewer = follow(f, 'plain')
  await until(() => viewer.state())
  viewer.press('go', 'deploy', { env: HIDDEN })
  await f.surfaces.settled()
  assert.match(f.delivered[0]!.text, /"env":"\[redacted\]"/u)
})
