// A fake worker for tests that drive a surface reader without a server. It
// holds a panel's shared model, answers each viewer's actions by changing the
// model or refusing them, and sends each viewer `SurfaceDown` envelopes, as
// the worker API will. The messages each way wait in a queue until a test
// delivers them, in order or out of it, or until a set latency has passed, so
// a test can make an update arrive late, an answer arrive before an update,
// or a viewer reconnect while its actions are on their way.
//
// It answers every action, by its number: applied, or refused with a
// sentence, which is also what a handler that throws gets. The rule that it
// keeps for its answers is the one that the worker API must keep: an action
// that changes several paths sends one update for each, and only the last of
// them says that the viewer's action has been applied, so the viewer keeps
// drawing its local change until all of the worker's change has arrived.
//
// Plain TypeScript with timers only, as the reader is, so that a test of the
// phone's renderer can use it too.

import type { SurfaceDown, SurfaceUp } from '../../extension-sdk/src/surfaces/envelope.js'
import {
  createSurfaceReader,
  type SurfaceActionMessage,
  type SurfaceReader,
  type SurfaceReaderOptions,
  type SurfaceReceived,
} from '../src/index.js'

const CATALOG = 'builddog/catalog/7'

/** The shared model as an action handler sees it. */
export type FakeModel = {
  read(path?: string): unknown
  /** Writes a value at a path; null or undefined removes it. Each write reaches every viewer as one update. */
  write(path: string, value: unknown): void
}

export type FakeWorkerOptions = {
  surface: string
  components: unknown[]
  data: Record<string, unknown>
  /**
   * What the worker does with an action: changes the model through `model`, or
   * answers a sentence to refuse it, which leaves the model as it was. One that
   * throws is refused too.
   */
  onAction?(action: SurfaceActionMessage['action'], model: FakeModel): string | void
  /** How many milliseconds a message takes each way. Without one, a message waits until the test delivers it. */
  latency?: { up?: number; down?: number }
}

export type FakeViewer = {
  reader: SurfaceReader
  /** The envelopes on their way to the reader, oldest first. */
  readonly down: readonly SurfaceDown[]
  /** The envelopes on their way to the worker, oldest first. */
  readonly up: readonly SurfaceUp[]
  /** What the reader answered for each envelope it was given, in order. */
  readonly received: readonly SurfaceReceived[]
  /** The sentences of the actions that the worker refused, as the reader gave them, in order. */
  readonly refusals: readonly string[]
  /** Gives the reader the oldest envelopes on their way: `count` of them, or all. */
  deliverDown(count?: number): void
  /** Gives the reader one envelope out of its order. */
  deliverDownAt(index: number): void
  /** Gives the worker the oldest actions on their way: `count` of them, or all. The worker answers each. */
  deliverUp(count?: number): void
  /** Delivers both ways until nothing is on its way. */
  settle(): void
  /** Drops what is on its way, and subscribes again: the worker forgets this viewer's edits and sends a fresh snapshot. */
  reconnect(): void
  /** Stops the viewer: nothing more reaches it. */
  close(): void
}

export type FakeWorker = {
  /** The shared model as the worker holds it. */
  read(path?: string): unknown
  readonly revision: number
  /** Changes the shared model as the worker itself would, and sends the change to every viewer. */
  update(path: string, value: unknown): void
  /** A viewer, with its own reader, subscribed now: its snapshot is delivered at once. */
  connect(options?: Partial<Omit<SurfaceReaderOptions, 'send'>>): FakeViewer
}

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

function segments(path: string): string[] {
  return path
    .split('/')
    .filter((each) => each !== '')
    .map((each) => each.replace(/~1/gu, '/').replace(/~0/gu, '~'))
}

function readAt(root: unknown, path: string): unknown {
  let current = root
  for (const segment of segments(path)) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function writeAt(root: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const parts = segments(path)
  if (parts.length === 0) return value === null || value === undefined ? {} : (clone(value) as Record<string, unknown>)
  let current: Record<string, unknown> = root
  for (const part of parts.slice(0, -1)) {
    if (current[part] === null || typeof current[part] !== 'object') current[part] = {}
    current = current[part] as Record<string, unknown>
  }
  const last = parts[parts.length - 1]!
  if (value !== null && value !== undefined) current[last] = clone(value)
  else if (Array.isArray(current)) current[Number(last)] = undefined
  else delete current[last]
  return root
}

type ViewerState = {
  viewer: FakeViewer
  down: SurfaceDown[]
  up: SurfaceUp[]
  /** The last action of this viewer that the worker has answered. */
  answered: number
  closed: boolean
}

export function createFakeWorker(options: FakeWorkerOptions): FakeWorker {
  let model = clone(options.data)
  let revision = 1
  const viewers = new Set<ViewerState>()

  function post(state: ViewerState, envelope: SurfaceDown): void {
    if (state.closed) return
    state.down.push(envelope)
    if (options.latency?.down !== undefined) setTimeout(() => state.viewer.deliverDown(1), options.latency.down)
  }

  function snapshot(): SurfaceDown {
    return {
      surface: options.surface,
      revision,
      appliedEdit: 0,
      message: {
        version: '1.0',
        createSurface: {
          surfaceId: options.surface,
          catalogId: CATALOG,
          components: clone(options.components),
          dataModel: clone(model),
        },
      },
    }
  }

  /**
   * Sends the model's changes to every viewer, one update for each path. The
   * viewer that acted hears its action answered on the last of them only, and on
   * the ones before with the answer that it had before.
   */
  function sendWrites(writes: { path: string; value: unknown }[], from?: { state: ViewerState; before: number }): void {
    writes.forEach((write, index) => {
      revision += 1
      const last = index === writes.length - 1
      for (const each of viewers)
        post(each, {
          surface: options.surface,
          revision,
          appliedEdit: from && each === from.state && !last ? from.before : each.answered,
          message: {
            version: '1.0',
            updateDataModel: {
              surfaceId: options.surface,
              path: write.path,
              ...(write.value === undefined ? {} : { value: clone(write.value) }),
            },
          },
        })
    })
  }

  function handle(state: ViewerState, up: SurfaceUp): void {
    const action = (up.message as SurfaceActionMessage).action
    const writes: { path: string; value: unknown }[] = []
    let working = clone(model)
    let refused: string | void
    try {
      refused = options.onAction?.(action, {
        read: (path = '/') => clone(readAt(working, path)),
        write: (path, value) => {
          working = writeAt(working, path, value)
          writes.push({ path, value: value === null ? undefined : value })
        },
      })
    } catch (error) {
      refused = `The panel could not do that: ${error instanceof Error ? error.message : String(error)}`
    }
    const before = state.answered
    state.answered = Math.max(state.answered, up.edit)
    if (typeof refused === 'string') {
      post(state, { surface: options.surface, revision, appliedEdit: state.answered, refused })
      return
    }
    model = working
    if (writes.length > 0) sendWrites(writes, { state, before })
    else post(state, { surface: options.surface, revision, appliedEdit: state.answered })
  }

  return {
    read: (path = '/') => clone(readAt(model, path)),
    get revision() {
      return revision
    },
    update(path, value) {
      model = writeAt(model, path, value)
      sendWrites([{ path, value: value === null ? undefined : value }])
    },
    connect(readerOptions = {}) {
      const state: ViewerState = { viewer: null as unknown as FakeViewer, down: [], up: [], answered: 0, closed: false }
      const received: SurfaceReceived[] = []
      const refusals: string[] = []
      const reader = createSurfaceReader({
        ...readerOptions,
        send: (up) => {
          if (state.closed) return
          state.up.push(up)
          if (options.latency?.up !== undefined) setTimeout(() => state.viewer.deliverUp(1), options.latency.up)
        },
      })
      const give = (envelope: SurfaceDown) => {
        const result = reader.receive(envelope)
        received.push(result)
        if (result.ok && result.refused !== undefined) refusals.push(result.refused)
      }
      const viewer: FakeViewer = {
        reader,
        get down() {
          return state.down
        },
        get up() {
          return state.up
        },
        received,
        refusals,
        deliverDown(count = state.down.length) {
          for (const envelope of state.down.splice(0, count)) give(envelope)
        },
        deliverDownAt(index) {
          const [envelope] = state.down.splice(index, 1)
          if (envelope) give(envelope)
        },
        deliverUp(count = state.up.length) {
          for (const up of state.up.splice(0, count)) handle(state, up)
        },
        settle() {
          for (let rounds = 0; rounds < 1000 && (state.up.length > 0 || state.down.length > 0); rounds++) {
            viewer.deliverUp()
            viewer.deliverDown()
          }
        },
        reconnect() {
          state.down.length = 0
          state.up.length = 0
          state.answered = 0
          give(snapshot())
        },
        close() {
          state.closed = true
          viewers.delete(state)
          reader.dispose()
        },
      }
      state.viewer = viewer
      viewers.add(state)
      give(snapshot())
      return viewer
    },
  }
}
