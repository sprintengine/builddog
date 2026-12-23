import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import type { StudioClient } from '../../packages/client-runtime/src/public'
import type { ComponentNode } from '../../packages/extension-sdk/src/components/tree'
import { createPanelWindow, type PanelControls } from '../../packages/extension-sdk/src/testing-window'
import type { ExtensionDoorMerge } from '../../packages/extension-sdk/src/door-merge'
import { createMergedDoorSession } from '../../packages/surface-reader/src/merge'
import type { SurfacePanelSession } from '../../packages/surface-reader/src/session'
import { createSurfacePanelSession } from '../../src/renderer/src/components/extensions/surfaces/surfacePanelSession'
import { holdMachineExtensions, type MachineExtensions } from '../../src/renderer/src/studio/machineExtensions'
import { surfacePanelsIn, type ClientId, type GateClient, type PanelRef } from './client'
import type { Matrix } from './matrix'

// The extensions leg of the gate. One small extension, kept in
// tests/cross-client/extension, is installed on each server the gate starts:
// the gate's own, the WSL-shaped distribution's and the SSH machine's. Each
// server hosts its own copy and runs its worker.
//
// On the gate's own server, the desktop window, the paired desktop and the
// phone each list the extension's panels and hold its counter panel the way
// that client holds one: the session its pane or its screen makes, over the
// connection that client already has. The gate then reads what each would
// draw, presses its buttons, kills the worker and offers each a panel written
// for another catalogue. What one client does, every client sees.
//
// Nothing is drawn on a screen here. Each client's own session checks every
// envelope and keeps the panel's tree, and the SDK's headless window
// (`createPanelWindow`) reads that tree and presses its buttons, as an
// extension author's own tests do.

/** The extension's install key: one installed from a folder is `local.<id>`. */
export const GATE_EXTENSION = 'local.gate-panel'
/** The sentence that the extension's worker refuses a press on "Refuse" with (extension/main.cjs). */
const WORKER_REFUSAL = 'The gate panel refuses this press.'

/** The extension's folder in the checkout. */
export function gateExtensionFolder(root: string): string {
  return join(root, 'tests', 'cross-client', 'extension')
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Wait until `check` holds, or say what never happened and what was there instead. */
async function eventually(check: () => boolean, what: string, ms = 20_000, instead?: () => string): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(`${what} did not happen within ${Math.round(ms / 1000)} s${instead ? ` (${instead()})` : ''}`)
    await sleep(25)
  }
}

/** One panel as a client holds it, with the person's hands on what it would draw. */
export type Held = {
  readonly who: string
  readonly controls: PanelControls
  readonly session: SurfacePanelSession
  /** Every sentence the client showed in place of the panel, in order. */
  readonly said: string[]
  /** The sentence the client shows in place of the panel now; null while it draws the panel. */
  unavailable(): string | null
  /** The panel's own refusal of this client's newest action; null when none. */
  refused(): string | null
  /** The viewer whose snapshot the client holds. */
  run(): string
  /** The words of the first element that `type` names, as drawn; null when none is drawn. */
  words(type: string): string | null
  /** What the client draws now, as JSON, for comparing with another client's. */
  drawn(): string
  until(check: (held: Held) => boolean, what: string, ms?: number): Promise<void>
  close(): void
}

/** Hold a panel's session with the headless window's hands on it. */
export function hold(who: string, session: SurfacePanelSession): Held {
  let gesture = false
  const window = createPanelWindow({
    dispatch(callback, args, edit) {
      const granted = gesture
      gesture = false
      session.dispatch(callback, args, { ...(edit === undefined ? {} : { edit }), gesture: granted })
    },
    // The gate waits on what the clients show, so an act is over once it was sent.
    act: async (run) => run(),
    grantGesture: () => {
      gesture = true
    },
    openUrl: () => undefined,
    chatRuntimes: [],
  })
  const said: string[] = []
  const redraw = (): void => {
    const state = session.state()
    if (state.unavailable !== null && said.at(-1) !== state.unavailable) said.push(state.unavailable)
    window.draw(state.view?.ok ? (state.view.tree as ComponentNode) : null)
  }
  const stop = session.subscribe(redraw)
  redraw()
  const held: Held = {
    who,
    controls: window.controls,
    session,
    said,
    unavailable: () => session.state().unavailable,
    refused: () => session.state().refused,
    run: () => session.state().run,
    words: (type) => (session.state().unavailable === null ? (window.controls.find({ type })?.text ?? null) : null),
    drawn: () => JSON.stringify(window.controls.tree()),
    until: (check, what, ms) =>
      eventually(
        () => check(held),
        `${who}: ${what}`,
        ms,
        () => `it shows ${JSON.stringify(held.unavailable() ?? held.words('Text') ?? 'nothing')}`,
      ),
    close() {
      stop()
      session.close()
    },
  }
  return held
}

/** The counter's line, as the worker writes it. */
const lineOf = (count: number, by: string) =>
  count === 0 ? 'Nobody has pressed yet.' : `Pressed ${count} times, last by ${by}.`

const counterShows = (line: string) => (held: Held) => held.unavailable() === null && held.words('Text') === line

/** The extension as one machine's Extensions page has it: installed, approved, switched on and running there. */
type Standing = { approved: boolean; on: boolean; running: boolean; blocked: string | null }

async function standingThere(machine: MachineExtensions, client: () => Promise<StudioClient>): Promise<Standing> {
  const [installed, switches, listed] = await Promise.all([
    machine.installed(),
    machine.switches(),
    client().then((studio) => studio.request('extension.list', {})),
  ])
  const view = installed.modules.find((module) => module.manifest.id === GATE_EXTENSION)
  const row = listed.modules.find((module) => module.id === GATE_EXTENSION)
  return {
    approved: view?.approval.state === 'approved',
    on: switches[GATE_EXTENSION] === true,
    running: row?.running === true,
    blocked: row?.blocked ?? null,
  }
}

/** The Extensions page of one machine, over the window's own client of it (machineExtensions.ts). */
function extensionsPageOf(name: string, route: string, client: () => Promise<StudioClient>): MachineExtensions {
  return holdMachineExtensions({ route, name }, () => ({
    client: client(),
    onState: () => () => undefined,
    release: () => undefined,
  }))
}

/**
 * The window installs the extension on one machine from its folder there, as
 * Settings ▸ Extensions does: installed, approved as it was shown, and
 * switched on. The machine then lists it as approved, on and running.
 */
async function installedThere(input: {
  leg: string
  machine: MachineExtensions
  client: () => Promise<StudioClient>
  /** The extension's folder as that machine names it. */
  folder: string
}): Promise<void> {
  const { leg, machine } = input
  if (!(await machine.manages())) throw new Error(`${leg}: the window's grant there does not manage extensions`)
  const installed = await machine.lifecycle.install(input.folder)
  if (!installed.ok) throw new Error(`${leg}: the extension was not installed: ${installed.message}`)
  if (installed.moduleId !== GATE_EXTENSION) throw new Error(`${leg}: it was installed as ${installed.moduleId}`)
  const listed = await machine.installed()
  const view = listed.modules.find((module) => module.manifest.id === GATE_EXTENSION)
  if (view?.approval.state !== 'pending')
    throw new Error(`${leg}: before the person approved it, its approval was ${JSON.stringify(view?.approval)}`)
  const approved = await machine.lifecycle.approve(GATE_EXTENSION, view.approval.fingerprint)
  if (!approved.ok) throw new Error(`${leg}: the extension was not approved: ${approved.message}`)
  const on = await machine.lifecycle.setEnabled(GATE_EXTENSION, true)
  if (!on.ok) throw new Error(`${leg}: the extension was not switched on: ${on.message}`)
  let standing: Standing | null = null
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await sleep(100)) {
    standing = await standingThere(machine, input.client)
    if (standing.approved && standing.on && standing.running) return
  }
  throw new Error(`${leg}: the extension is not approved, on and running there: ${JSON.stringify(standing)}`)
}

/** The extension as another machine hosts it, with the window's hands on its counter. */
export type Hosted = {
  leg: Extract<ClientId, 'ssh' | 'wsl'>
  machine: MachineExtensions
  client: () => Promise<StudioClient>
  counter: Held
  close(): void
}

/**
 * Another machine hosts its own copy of the extension, and the desktop manages
 * it there: the window installs it from a folder on that machine, draws its
 * counter over the window's own client of that machine, and presses it. The
 * worker on that machine answers the press.
 */
export async function hostedThere(input: {
  leg: Extract<ClientId, 'ssh' | 'wsl'>
  /** The machine as the window names it, and its route. */
  name: string
  route: string
  /** The window's client of that machine's own Studio. */
  client: () => Promise<StudioClient>
  /** The extension's folder as that machine names it. */
  folder: string
  /** A workspace of that machine's, whose pane draws the panel. */
  workspaceId: string
}): Promise<Hosted> {
  const { leg, client } = input
  const machine = extensionsPageOf(input.name, input.route, client)
  let counter: Held | null = null
  try {
    await installedThere({ leg, machine, client, folder: input.folder })
    const studio = await client()
    // What the "+" menu of a pane offers for a chat on that machine: the machine's own answer.
    const rows = surfacePanelsIn(await studio.request('extension.contributions', {}))
    if (!rows.some((row) => row.extensionId === GATE_EXTENSION && row.panelId === 'counter'))
      throw new Error(`${leg}: the machine's panels do not list the counter: ${JSON.stringify(rows)}`)
    // A pane tab that shows a panel of that machine (SurfacePanelPane.tsx).
    const held = hold(
      leg,
      createSurfacePanelSession({
        client: studio,
        panel: { extensionId: GATE_EXTENSION, panelId: 'counter', workspaceId: input.workspaceId },
        openUrl: () => undefined,
        openChat: () => false,
        quoteInChat: () => false,
        openFile: () => undefined,
        locale: 'en',
      }),
    )
    counter = held
    await held.until(counterShows(lineOf(0, '')), 'the counter drawn from the machine’s worker')
    await held.controls.press({ role: 'button', text: 'Add one' })
    // The window's connection there is the owner's, and the worker names who pressed from its grant.
    await held.until(counterShows(lineOf(1, 'owner')), 'its press answered by the worker there')
    return {
      leg,
      machine,
      client,
      counter: held,
      close() {
        held.close()
        machine.release()
      },
    }
  } catch (error) {
    counter?.close()
    machine.release()
    throw error
  }
}

/**
 * The window switches the extension off and on again on a machine that hosts
 * it. Off, the machine lists it as off and not running, and the open panel
 * says that it was switched off. On again, the panel is drawn from a new
 * snapshot with what the worker kept. What the panel said is judged last, so
 * that everything else here is checked whatever it said.
 */
export async function switchedThere(hosted: Hosted): Promise<void> {
  const { leg, machine, client, counter } = hosted
  const firstRun = counter.run()
  const told = counter.said.length
  const off = await machine.lifecycle.setEnabled(GATE_EXTENSION, false)
  if (!off.ok) throw new Error(`${leg}: the extension was not switched off: ${off.message}`)
  await counter.until((held) => held.said.length > told, 'the panel saying that it is not drawn once switched off')
  const said = counter.said.at(-1)!
  const standing = await standingThere(machine, client)
  if (standing.on || standing.running)
    throw new Error(`${leg}: switched off, the machine still has it ${JSON.stringify(standing)}`)
  const on = await machine.lifecycle.setEnabled(GATE_EXTENSION, true)
  if (!on.ok) throw new Error(`${leg}: the extension was not switched on again: ${on.message}`)
  await counter.until(
    (held) => counterShows(lineOf(1, 'owner'))(held) && held.run() !== firstRun,
    'the counter drawn again, from a new snapshot, with what the worker kept',
    30_000,
  )
  const back = await standingThere(machine, client)
  if (!back.on || !back.running)
    throw new Error(`${leg}: switched on again, the machine has it ${JSON.stringify(back)}`)
  if (!/was switched off/u.test(said))
    throw new Error(`${leg}: switched off, the open panel said ${JSON.stringify(said)}, not that it was switched off`)
}

/** The merged door's model, as one server's own session holds it: its count and its item's title. */
function boardOf(session: SurfacePanelSession): { count: string | null; item: string | null } {
  const state = session.state()
  const found: { count: string | null; item: string | null } = { count: null, item: null }
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const { type, props, children } = node as { type?: string; props?: Record<string, unknown>; children?: unknown }
    // The reader draws a Text's words as its one string child.
    if (type === 'Text' && found.count === null && Array.isArray(children))
      found.count = children.filter((child) => typeof child === 'string').join('')
    if (type === 'ListItem' && found.item === null) found.item = String(props?.title ?? '')
    if (Array.isArray(children)) for (const child of children) walk(child)
  }
  if (state.view?.ok) walk(state.view.tree)
  return found
}

/**
 * Two servers have the extension: the desktop's own and another machine. The
 * window shows one door for it, merged from both, as the door's pane does
 * (SurfaceDoorPane.tsx): each machine lists the door with the same `merge`,
 * the window holds a session on each, and the merge layer draws one door. It
 * holds both machines' items and their counts added up. A press on the other
 * machine's item is answered by that machine's worker alone.
 */
export async function mergedThere(input: {
  leg: Extract<ClientId, 'ssh' | 'wsl'>
  /** The other machine as the window names it, and its route. */
  name: string
  route: string
  /** The window's client of the desktop's own server. */
  own: () => Promise<StudioClient>
  /** The window's client of the other machine's server. */
  there: () => Promise<StudioClient>
}): Promise<void> {
  const { leg } = input
  const mergeOn = async (studio: StudioClient, where: string): Promise<ExtensionDoorMerge> => {
    const listed = await studio.request('extension.contributions', {})
    const extension = listed.extensions.find((each) => each.id === GATE_EXTENSION)
    const door = extension?.extension.contributes.doors?.find((each) => each.id === 'board')
    const merge = door && 'merge' in door ? door.merge : undefined
    if (!merge) throw new Error(`${leg}: ${where} lists no merged board door: ${JSON.stringify(door ?? null)}`)
    return merge
  }
  const [ownStudio, thereStudio] = await Promise.all([input.own(), input.there()])
  const merge = await mergeOn(ownStudio, 'the desktop')
  const mergeThere = await mergeOn(thereStudio, 'the other machine')
  if (JSON.stringify(merge) !== JSON.stringify(mergeThere))
    throw new Error(`${leg}: the two machines declare different merges: ${JSON.stringify([merge, mergeThere])}`)
  const open = (studio: StudioClient): SurfacePanelSession =>
    createSurfacePanelSession({
      client: studio,
      panel: { extensionId: GATE_EXTENSION, panelId: 'board', workspaceId: null },
      openUrl: () => undefined,
      openChat: () => false,
      quoteInChat: () => false,
      openFile: () => undefined,
      locale: 'en',
    })
  const own = open(ownStudio)
  const there = open(thereStudio)
  const warned: string[] = []
  const merged = createMergedDoorSession(
    { merge, words: { onMachine: (label, machine) => `${label} on ${machine}` }, warn: (line) => warned.push(line) },
    [
      { key: 'local', name: 'This computer', session: own, own: true },
      { key: input.route, name: input.name, session: there },
    ],
  )
  const door = hold(leg, merged)
  try {
    const items = () => door.controls.findAll({ type: 'ListItem' })
    await door.until(
      (held) => held.unavailable() === null && items().length === 2,
      'one door with both machines’ items',
    )
    const ownItem = boardOf(own).item
    const thereItem = boardOf(there).item
    if (!ownItem || !thereItem || ownItem === thereItem)
      throw new Error(`${leg}: the two machines' items are not told apart: ${JSON.stringify([ownItem, thereItem])}`)
    const titles = items().map((item) => String(item.props.title))
    if (!titles.includes(ownItem) || !titles.includes(thereItem))
      throw new Error(`${leg}: the merged door draws ${JSON.stringify(titles)}, not both machines' items`)
    const keys = new Set(items().map((item) => item.key))
    if (keys.size !== 2) throw new Error(`${leg}: both machines' items are drawn under one key`)
    await door.until((held) => held.words('Text') === '2', 'the count added up from both machines')
    await door.controls.press({ type: 'ListItem', label: thereItem })
    await door.until((held) => held.words('Text') === '3', 'the press counted once, by the machine whose item it was')
    const counts = () => `the desktop has ${boardOf(own).count}, the other machine ${boardOf(there).count}`
    await eventually(() => boardOf(there).count === '2', `${leg}: the other machine counting the press`, 20_000, counts)
    if (boardOf(own).count !== '1')
      throw new Error(`${leg}: the press on the other machine's item reached the desktop too: ${boardOf(own).count}`)
    if (warned.length) throw new Error(`${leg}: the merge layer warned: ${warned.join('; ')}`)
  } finally {
    door.close()
  }
}

/** The extension worker that a server's process runs now, or null when it runs none. */
function workerOf(serverPid: number): number | null {
  const worker = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/u))
    .find(([, ppid, ...command]) => Number(ppid) === serverPid && command.join(' ').includes('extension-worker'))
  return worker ? Number(worker[0]) : null
}

export async function runExtensionsLeg(input: {
  root: string
  matrix: Matrix
  /** The desktop window, and its own client of the gate's server: the owner's connection. */
  desktop: GateClient & { studio(): Promise<StudioClient> }
  peer: GateClient
  phone: GateClient
  /** A second phone, whose pairing may only read the chats. */
  readingPhone: GateClient
  /** The project on the gate's server whose panes draw the panel. */
  workspaceId: string
  /** The server's process now. */
  serverPid: () => number
}): Promise<void> {
  const { matrix, desktop, peer, phone } = input
  matrix.simulate(
    "a panel's drawing: no screen draws one; each client's own session holds the panel, and the SDK's headless window reads its tree and presses its buttons",
  )
  const viewers = [desktop, peer, phone]
  // Who the worker is told pressed, which the server reads from the connection's grant. The window's is the
  // owner's, and so is each paired device's here: the gate pairs them with every scope, which makes a device
  // the owner's own (host.ts).
  const pressedBy = 'owner'
  const panel = (panelId: string): PanelRef => ({
    extensionId: GATE_EXTENSION,
    panelId,
    workspaceId: input.workspaceId,
  })
  const counters = new Map<GateClient, Held>()
  const opened: Held[] = []
  const open = async (client: GateClient, panelId: string): Promise<Held> => {
    if (!client.panels) throw new Error(`${client.id} has no way to draw a surface panel`)
    const held = hold(client.id, await client.panels.open(panel(panelId)))
    opened.push(held)
    return held
  }
  const everyone = (line: string, what: string) =>
    Promise.all([...counters.values()].map((held) => held.until(counterShows(line), what)))
  let count = 0
  const shown = () => lineOf(count, pressedBy)

  try {
    // extension: the window installs it on the gate's server, and its worker starts.
    const page = extensionsPageOf('this computer', 'local', () => desktop.studio())
    const installed = await matrix.run('desktop', 'extension', async () => {
      await installedThere({
        leg: 'desktop',
        machine: page,
        client: () => desktop.studio(),
        folder: gateExtensionFolder(input.root),
      })
      // A worker with nothing to do is not started; the first viewer of a panel starts it.
      const first = await open(desktop, 'counter')
      await first.until(counterShows(lineOf(0, '')), 'the counter drawn')
      first.close()
      if (workerOf(input.serverPid()) === null)
        throw new Error('the server runs no extension worker, though its panel was drawn')
    })
    page.release()

    // panel: each client lists the extension's panels its own way and holds the counter.
    for (const client of viewers)
      await matrix.run(client.id, 'panel', async () => {
        if (!installed) throw new Error('the extension was not installed, so there is no panel to draw')
        if (!client.panels) throw new Error(`${client.id} has no way to draw a surface panel`)
        const listed = await client.panels.list()
        if (!listed.some((each) => each.extensionId === GATE_EXTENSION && each.panelId === 'counter'))
          throw new Error(`${client.id}: its list of panels has no counter: ${JSON.stringify(listed)}`)
        const held = await open(client, 'counter')
        await held.until(counterShows(lineOf(0, '')), 'the counter drawn')
        counters.set(client, held)
        // The same content as the desktop window draws: every component, its place and its words.
        const reference = counters.get(desktop)
        if (reference && held.drawn() !== reference.drawn())
          throw new Error(
            `${client.id} draws another panel than the desktop window:\n${held.drawn()}\n${reference.drawn()}`,
          )
      })

    // frame: the desktop window and the paired desktop each build the door's frame document on their own
    // connection, follow the extension's pushes, and ring the worker through the frame. The worker is told
    // the client that drew the frame, and its push reaches that client. The paired desktop does it as a
    // pane of its window holds a frame of the chat's machine (extensionFrameStudio.ts). The phone draws no frames.
    for (const client of [desktop, peer])
      await matrix.run(client.id, 'frame', async () => {
        if (!installed) throw new Error('the extension was not installed, so there is no door to draw')
        const frames = client === peer ? peer.device?.frames?.() : undefined
        if (frames) {
          const heard: unknown[] = []
          const stop = frames.onEvents(GATE_EXTENSION, (event) => heard.push(event.payload))
          try {
            const document = await frames.frame({ moduleId: GATE_EXTENSION, point: 'doors', id: 'door' })
            if (!document.html.includes('Gate door')) throw new Error('the frame document does not carry the door')
            const rang = await frames.call({
              moduleId: GATE_EXTENSION,
              frame: document.hash,
              method: 'worker.operate',
              params: { method: 'ring', params: {} },
            })
            if (!rang.ok) throw new Error(`the call through the frame was refused: ${rang.message}`)
            const by = (await frames.client).grant.clientId
            await eventually(
              () => heard.some((payload) => (payload as { by?: unknown } | null)?.by === by),
              `the worker's push naming ${by}`,
              20_000,
              () => `heard ${JSON.stringify(heard)}`,
            )
            return
          } finally {
            stop()
            frames.release()
          }
        }
        const ask =
          client === desktop
            ? async <T>(work: (studio: StudioClient) => Promise<T>) => work(await desktop.studio())
            : peer.device?.ask
        if (!ask) throw new Error(`${client.id} has no connection of its own to the server`)
        await ask(async (studio) => {
          const heard: unknown[] = []
          const stop = studio.subscribe(
            'extension.events',
            { moduleId: GATE_EXTENSION },
            {
              onPayload: (event) => heard.push(event.payload),
            },
          )
          try {
            const document = await studio.request('extension.frame', {
              moduleId: GATE_EXTENSION,
              point: 'doors',
              id: 'door',
            })
            if (!document.html.includes('Gate door')) throw new Error('the frame document does not carry the door')
            const rang = await studio.request('extension.call', {
              moduleId: GATE_EXTENSION,
              frame: document.hash,
              method: 'worker.operate',
              params: { method: 'ring', params: {} },
              commandId: `frame-${client.id}`,
            })
            if (!rang.ok) throw new Error(`the call through the frame was refused: ${rang.message}`)
            const by = studio.grant.clientId
            await eventually(
              () => heard.some((payload) => (payload as { by?: unknown } | null)?.by === by),
              `the worker's push naming ${by}`,
              20_000,
              () => `heard ${JSON.stringify(heard)}`,
            )
          } finally {
            stop()
          }
        })
      })

    // action: each client presses in turn, the phone first; the worker answers, and every client sees it.
    for (const client of [...viewers].reverse())
      await matrix.run(client.id, 'action', async () => {
        const held = counters.get(client)
        if (!held) throw new Error(`${client.id} holds no counter to press`)
        await held.controls.press({ role: 'button', text: 'Add one' })
        // Counted here whatever follows, so that the next row waits for the right line.
        count += 1
        await everyone(shown(), `the press by ${client.id} answered by the worker`)
        if (held.refused() !== null) throw new Error(`${client.id}: its press was refused: ${held.refused()}`)
      })

    // worker: the worker is killed. Every client says so, then draws the panel again from a new snapshot
    // with what the worker kept, and a press is answered by the worker that came back.
    const before = new Map([...counters].map(([client, held]) => [client, { run: held.run(), said: held.said.length }]))
    let killed: number | null = null
    let killProblem: string | null = null
    try {
      killed = workerOf(input.serverPid())
      if (killed === null) throw new Error('the server runs no extension worker to kill')
      process.kill(killed, 'SIGKILL')
    } catch (error) {
      killProblem = error instanceof Error ? error.message : String(error)
    }
    for (const client of viewers)
      await matrix.run(client.id, 'worker', async () => {
        if (killProblem) throw new Error(killProblem)
        const held = counters.get(client)
        const was = before.get(client)
        if (!held || !was) throw new Error(`${client.id} held no counter when the worker was killed`)
        await held.until((each) => each.said.length > was.said, 'the panel saying that its worker stopped', 30_000)
        await held.until(
          (each) => counterShows(shown())(each) && each.run() !== was.run,
          'the counter drawn again, from a new snapshot, with what the worker kept',
          30_000,
        )
        const now = workerOf(input.serverPid())
        if (now === null || now === killed) throw new Error('the server did not start a new worker')
      })

    // away: the phone is cut off from its desktop with the panel open. It says that the desktop is out of
    // reach, and once the desktop answers again the panel is live: a press there is answered.
    await matrix.run('phone', 'away', async () => {
      const held = counters.get(phone)
      if (!held || !phone.panels?.watchAway) throw new Error('the phone holds no counter to be cut off from')
      const heard: Array<string | null> = []
      const stop = phone.panels.watchAway((away) => heard.push(away))
      const cutRun = held.run()
      try {
        phone.cut()
        await eventually(() => typeof heard.at(-1) === 'string', 'the phone saying that the desktop is out of reach')
        phone.heal()
        phone.resume?.()
        await eventually(
          () => heard.at(-1) === null,
          'the sentence going once the desktop answers again',
          30_000,
          () => `it still says ${JSON.stringify(heard.at(-1))}`,
        )
      } finally {
        phone.heal()
        stop()
      }
      // The desktop gives the panel a new viewer on the new connection, and drops a press that names the
      // old one. The connection is back before that viewer's snapshot is, so the press waits for the snapshot.
      await held.until(
        (each) => counterShows(shown())(each) && each.run() !== cutRun,
        'the counter drawn from a new snapshot after the desktop came back',
        30_000,
      )
      await held.controls.press({ role: 'button', text: 'Add one' })
      count += 1
      await everyone(shown(), 'the phone’s press after it came back answered by the worker')
    })

    // refusal: what a client is refused, it is refused in a sentence, and it goes on. The worker refuses a
    // press; a panel written for a newer catalogue than the client knows is not drawn; one written for an
    // older catalogue is drawn. A phone whose pairing may only read draws the counter and may not press it.
    for (const client of viewers)
      await matrix.run(client.id, 'refusal', async () => {
        const held = counters.get(client)
        if (!held) throw new Error(`${client.id} holds no counter`)
        // A press that the worker refuses is answered to the client that pressed, and to no other.
        await held.controls.press({ role: 'button', text: 'Add one' })
        count += 1
        await everyone(shown(), `the press by ${client.id} before its refusal`)
        await held.controls.press({ role: 'button', text: 'Refuse' })
        await held.until((each) => each.refused() !== null, 'the worker’s refusal of its press')
        if (held.refused() !== WORKER_REFUSAL)
          throw new Error(`${client.id}: the refusal reads ${JSON.stringify(held.refused())}`)
        for (const [other, theirs] of counters)
          if (other !== client && theirs.refused() !== null)
            throw new Error(`${other.id} was shown the refusal of a press by ${client.id}`)
        // Its next press leaves the refusal behind, so the next client starts with none shown.
        await held.controls.press({ role: 'button', text: 'Add one' })
        count += 1
        await everyone(shown(), `the press by ${client.id} after its refusal`)
        if (held.refused() !== null)
          throw new Error(`${client.id} still shows a refusal after a press that was applied`)

        const older = await open(client, 'older')
        await older.until(
          (each) => each.words('Text') === 'Written for an older catalogue.',
          'a panel written for the catalogue before its own drawn',
        )
        older.close()
        const newer = await open(client, 'newer')
        await newer.until((each) => each.unavailable() !== null, 'a sentence in place of a panel that it cannot read')
        if (!/couldn’t read/u.test(newer.unavailable()!) || newer.controls.tree() !== null)
          throw new Error(
            `${client.id}: a panel written for a newer catalogue was answered with ${JSON.stringify(newer.unavailable())}`,
          )
        newer.close()

        if (client === phone) {
          const reading = await open(input.readingPhone, 'counter')
          await reading.until(counterShows(shown()), 'the counter drawn for a pairing that may only read')
          await reading.controls.press({ role: 'button', text: 'Add one' })
          await reading.until(
            (each) => each.refused() !== null,
            'the refusal of a press by a pairing that may only read',
          )
          if (!/may look at this panel but not change it/u.test(reading.refused()!))
            throw new Error(`a pairing that may only read was refused with ${JSON.stringify(reading.refused())}`)
          reading.close()
        }
        // It goes on: the counter that it held throughout still draws what the worker has.
        if (!counterShows(shown())(held))
          throw new Error(`${client.id}: after its refusals the counter shows ${JSON.stringify(held.words('Text'))}`)
      })
  } finally {
    for (const held of opened) held.close()
  }
}
