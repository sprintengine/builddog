import { isStudioSecretName, STUDIO_SECRET_LIMITS } from './agent-secrets.js'
import {
  studioParams,
  studioParamsRefused,
  type StudioMethodTable,
  type StudioParamsRefusal,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import { studioUtf8Bytes } from './envelope.js'
import { STUDIO_SURFACE_PANELS_CAPABILITY, STUDIO_SURFACE_SECRETS_CAPABILITY } from './handshake.js'

// An extension's surface panels, for every client that reaches the Studio
// that runs the extension. A surface panel is A2UI 1.0 data that the
// extension's worker owns. A client draws it with its own controls through
// the surface reader (`@builddog/surface-reader`), and no code of the
// extension runs in the client.
//
// A client follows one panel with the push `surfaces.panel`. The Studio makes
// a viewer of the panel for the subscription and gives it an id of its own,
// which every push carries. The first envelope under a viewer id is the
// surface's snapshot (a `createSurface`, then its layout). The Studio may end
// a viewer and make a new one under a new id while the subscription lasts:
// the worker restarted, the panel started the surface again, or the client
// could not keep up. The client's reader then takes the new snapshot, which
// starts its action numbers again. A viewer id is never used twice.
//
// The client sends an action up with `surfaces.act`, naming the viewer id of
// the newest envelope that it applied. An action for a viewer that has ended
// is dropped without an answer, because the snapshot under the new viewer
// has already started the client's numbers again. `surfaces.reopen` hands
// the panel's view new `args`, as `openPanel` does for a panel that is
// already open.
//
// What a person types in a SecretField is not an action. It goes up with
// `surfaces.saveSecret`, apart from every message that the panel reads, and
// the Studio saves it into the extension's own secrets. The panel hears only
// that it was saved, as the field's own action.
//
// Reading a panel is `extensions:read`, as reading an extension is. What an
// action may do is the panel's to decide: the Studio builds the invoker that
// the panel judges from the connection's own grant for each action, never
// from anything the client says. Subscriptions end with the connection.

/** One A2UI 1.0 message. Opaque here: the surface reader checks it. */
export type StudioSurfaceMessage = Record<string, unknown>

/** One envelope from a panel's worker to one viewer: `SurfaceDown` of `@builddog/extension-sdk/surfaces`. */
export type StudioSurfaceDown = {
  /** The panel's surface id. */
  surface: string
  /** The revision of the panel's shared model after these messages. */
  revision: number
  /** The highest action number from this viewer that the worker has applied or refused. */
  appliedEdit: number
  /** The messages to apply, all of them or none. */
  messages?: StudioSurfaceMessage[]
  /** Why the action numbered `appliedEdit` was refused, as a sentence for the person. */
  refused?: string
}

/** One action from a viewer: `SurfaceUp` of `@builddog/extension-sdk/surfaces`. */
export type StudioSurfaceUp = {
  surface: string
  /** The viewer's number for this action, from one. */
  edit: number
  /** The revision that the viewer had applied when the person acted. */
  revision: number
  /** The A2UI `action` message. */
  message: StudioSurfaceMessage
}

/** What a person saved in a SecretField: the value, with the name and the sites that the client showed beside it. */
export type StudioSurfaceSecret = {
  name: string
  /** The https origins that the value may be sent to, and no others. */
  sites: string[]
  value: string
}

/** What `surfaces.panel` pushes. */
export type StudioSurfacePush =
  /** One envelope for the viewer named. A new viewer id starts with the surface's snapshot. */
  | { type: 'down'; viewer: string; down: StudioSurfaceDown }
  /**
   * The panel cannot be drawn now, and why, in one sentence: its worker is
   * not running, or the panel refused the viewer. The subscription stays, and
   * a snapshot under a new viewer id follows once the panel can be drawn.
   */
  | { type: 'unavailable'; message: string }

/** What a subscription names: the extension, its panel, and the workspace whose pane draws it. */
export type StudioSurfacePanelRef = {
  extensionId: string
  panelId: string
  /** The workspace whose pane draws the panel; null for none. */
  workspaceId: string | null
  /** The agent of that workspace whose chat was in front when the panel was opened; absent when none was. */
  agentId?: string
  /** What `openPanel` handed the panel, as JSON. */
  args?: unknown
}

export type StudioSurfacesMethodMap = {
  /**
   * Send one action up to the viewer named. Answered once the Studio has
   * taken it; the panel answers with an envelope. It may change the
   * extension's data, so it is a mutation, audited under its `commandId` and
   * never sent again to a restarted Studio. A resend on a new connection names
   * a viewer that is gone, so it is dropped rather than matched on its id.
   */
  'surfaces.act': { params: { viewer: string; up: StudioSurfaceUp; commandId: string }; result: Record<string, never> }
  /**
   * Save a SecretField's value into the secrets of the extension whose panel
   * the viewer is of. No answer, push or log line carries the value, and the
   * panel's code is never given it.
   */
  'surfaces.saveSecret': {
    params: { viewer: string; secret: StudioSurfaceSecret; commandId: string }
    result: Record<string, never>
    /** `conflict`: it could not be kept, in a sentence for the person. */
    errors: 'not_found' | 'conflict'
  }
  /**
   * The panel is opened again with new `args`: the viewer's own view starts
   * again from them. It changes nothing that another viewer sees, and sent
   * twice it starts the view from the same args, so it is a read.
   */
  'surfaces.reopen': { params: { viewer: string; args?: unknown }; result: Record<string, never> }
}

export type StudioSurfacesMethod = keyof StudioSurfacesMethodMap

export type StudioSurfacesTopicMap = {
  /** One surface panel, drawn while subscribed. */
  'surfaces.panel': { params: StudioSurfacePanelRef; payload: StudioSurfacePush; stream: 'push' }
}

// ── Limits ──────────────────────────────────────────────────────────────────

export const STUDIO_SURFACE_LIMITS = {
  /**
   * One envelope down as JSON, in UTF-8 bytes, refused before anything reads
   * it. A panel's shared model is at most 448 KiB and a viewer's view 32 KiB,
   * so a snapshot of a full panel fits with room for its layout.
   */
  downBytes: 1024 * 1024,
  /** One action up as JSON, in UTF-8 bytes. An action carries a name and a small context, never a document. */
  upBytes: 64 * 1024,
  /** A refusal's sentence, in characters. */
  refusalChars: 1024,
  /** Messages in one envelope: the reader's own limit (`SURFACE_ENVELOPE_MAX_MESSAGES`). */
  messagesPerEnvelope: 256,
  /** `args` as JSON, in UTF-8 bytes, and how deep it nests: what `openPanel` takes (`PANEL_OPEN_ARGS_MAX_BYTES`). */
  argsBytes: 8 * 1024,
  argsDepth: 32,
  /**
   * Surface panels that one connection follows at once. One window draws a
   * panel per pane tab that shows one, and no layout shows this many. A
   * connection that is not one of Studio's own windows holds at most 32
   * subscriptions over every topic together, so for it this bound is reached
   * only when it follows panels and nothing else; it binds Studio's own
   * windows, which may hold 512.
   */
  subscriptionsPerConnection: 32,
  /**
   * Viewers of one panel at once, over every connection and workspace. Each
   * flush of the panel's changes is worked out once per viewer in the
   * worker, so this bounds the worker's work for one change.
   */
  viewersPerPanel: 64,
  /**
   * Envelopes and bytes waiting to go to one viewer. Past either, what waits
   * is dropped and the viewer starts again from a fresh snapshot: a full
   * snapshot fits in the bytes, so a slow viewer never holds more than this.
   */
  queuedEnvelopes: 32,
  queuedBytes: 2 * 1024 * 1024,
  /**
   * A viewer's actions that wait for the one before them to be answered: the
   * reader's own bound on the edits that it waits on. Past it, the viewer
   * starts again from a fresh snapshot, since an action is never dropped
   * without an answer.
   */
  waitingActions: 64,
} as const

// ── Validation ──────────────────────────────────────────────────────────────

const refuse = (message: string, code?: 'too_large'): StudioParamsRefusal => studioParamsRefused(message, code)

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function id(value: unknown, max = 200): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}
function count(value: unknown, from: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= from
}

/** Whether `value` nests arrays or objects deeper than `max`, found without walking past it. */
function nestsDeeperThan(value: unknown, max: number): boolean {
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }]
  while (stack.length > 0) {
    const { value: next, depth } = stack.pop()!
    if (next === null || typeof next !== 'object') continue
    if (depth >= max) return true
    for (const member of Object.values(next)) stack.push({ value: member, depth: depth + 1 })
  }
  return false
}

/** `args` as a subscription or a reopen takes it: absent, or JSON within the limits that `openPanel` holds it to. */
function parseArgs(value: unknown): StudioParsed<{ args?: unknown }> {
  if (value === undefined) return studioParams({})
  const bytes = studioUtf8Bytes(JSON.stringify(value) ?? '')
  if (bytes > STUDIO_SURFACE_LIMITS.argsBytes)
    return refuse(
      `"args" takes ${bytes} bytes as JSON, and a panel is handed at most ${STUDIO_SURFACE_LIMITS.argsBytes}.`,
      'too_large',
    )
  if (nestsDeeperThan(value, STUDIO_SURFACE_LIMITS.argsDepth))
    return refuse(`"args" nests deeper than ${STUDIO_SURFACE_LIMITS.argsDepth} levels.`, 'too_large')
  return studioParams({ args: value })
}

/**
 * An action as the Studio takes it: its size first, then its shape, with
 * members that it does not define dropped. The worker's panel reads the
 * message itself.
 */
export function parseStudioSurfaceUp(value: unknown): StudioParsed<StudioSurfaceUp> {
  if (!record(value)) return refuse('"up" is { surface, edit, revision, message }.')
  const bytes = studioUtf8Bytes(JSON.stringify(value))
  if (bytes > STUDIO_SURFACE_LIMITS.upBytes)
    return refuse(
      `An action takes ${bytes} bytes, and a panel takes at most ${STUDIO_SURFACE_LIMITS.upBytes}.`,
      'too_large',
    )
  if (!id(value.surface, 512)) return refuse('"surface" is the panel\'s surface id.')
  if (!count(value.edit, 1)) return refuse('"edit" is this action\'s number, from 1.')
  if (!count(value.revision, 0)) return refuse('"revision" is the revision the viewer had applied.')
  if (!record(value.message)) return refuse('"message" is the A2UI action message.')
  return studioParams({ surface: value.surface, edit: value.edit, revision: value.revision, message: value.message })
}

/**
 * An envelope down as a client takes it, already measured: its shape, with
 * members that it does not define dropped, or null. The reader checks its
 * messages.
 */
export function parseStudioSurfaceDown(value: unknown): StudioSurfaceDown | null {
  if (!record(value) || !id(value.surface, 512)) return null
  if (!count(value.revision, 0) || !count(value.appliedEdit, 0)) return null
  const { messages, refused } = value
  if (messages !== undefined) {
    if (!Array.isArray(messages) || messages.length > STUDIO_SURFACE_LIMITS.messagesPerEnvelope) return null
    if (!messages.every(record)) return null
  }
  if (refused !== undefined && !(typeof refused === 'string' && refused.length <= STUDIO_SURFACE_LIMITS.refusalChars))
    return null
  return {
    surface: value.surface,
    revision: value.revision,
    appliedEdit: value.appliedEdit,
    ...(messages === undefined ? {} : { messages: messages as StudioSurfaceMessage[] }),
    ...(refused === undefined ? {} : { refused: refused as string }),
  }
}

const VIEWER = '"viewer" is the viewer id that the newest envelope carried.'
const COMMAND_ID = '"commandId" is the client\'s id for this action.'

const surfaces = { scope: 'extensions:read', mutation: false, capability: STUDIO_SURFACE_PANELS_CAPABILITY } as const

export const STUDIO_SURFACES_METHODS: StudioMethodTable<StudioSurfacesMethodMap> = {
  'surfaces.act': {
    ...surfaces,
    mutation: true,
    params: (value) => {
      if (!id(value.viewer)) return refuse(VIEWER)
      if (!id(value.commandId)) return refuse(COMMAND_ID)
      const up = parseStudioSurfaceUp(value.up)
      if (!up.ok) return up
      return studioParams({ viewer: value.viewer, up: up.params, commandId: value.commandId })
    },
  },
  'surfaces.saveSecret': {
    scope: 'extensions:operate',
    mutation: true,
    capability: STUDIO_SURFACE_SECRETS_CAPABILITY,
    params: (value) => {
      if (!id(value.viewer)) return refuse(VIEWER)
      if (!id(value.commandId)) return refuse(COMMAND_ID)
      // A refusal never quotes what it refuses: it may be the secret.
      const secret = value.secret
      if (!record(secret)) return refuse('"secret" is { name, sites, value }.')
      if (!isStudioSecretName(secret.name)) return refuse('"name" is the name that the field gives its secret.')
      const { sites } = secret
      if (
        !Array.isArray(sites) ||
        sites.length === 0 ||
        sites.length > STUDIO_SECRET_LIMITS.sites ||
        !sites.every((site) => id(site, 512))
      )
        return refuse(`"sites" lists 1 to ${STUDIO_SECRET_LIMITS.sites} https origins.`)
      if (!id(secret.value, STUDIO_SECRET_LIMITS.valueChars))
        return refuse(`"value" is text of at most ${STUDIO_SECRET_LIMITS.valueChars} characters.`)
      return studioParams({
        viewer: value.viewer,
        secret: { name: secret.name, sites: [...sites] as string[], value: secret.value },
        commandId: value.commandId,
      })
    },
  },
  'surfaces.reopen': {
    ...surfaces,
    params: (value) => {
      if (!id(value.viewer)) return refuse(VIEWER)
      const args = parseArgs(value.args)
      if (!args.ok) return args
      return studioParams({ viewer: value.viewer, ...args.params })
    },
  },
}

export const STUDIO_SURFACES_TOPICS: StudioTopicTable<StudioSurfacesTopicMap> = {
  'surfaces.panel': {
    scope: 'extensions:read',
    capability: STUDIO_SURFACE_PANELS_CAPABILITY,
    push: true,
    params: (value) => {
      if (!id(value.extensionId)) return refuse('"extensionId" names the extension.')
      if (!id(value.panelId)) return refuse('"panelId" names the panel in its extension.json.')
      if (!(value.workspaceId === null || id(value.workspaceId)))
        return refuse('"workspaceId" names the workspace whose pane draws the panel, or is null for none.')
      if (!(value.agentId === undefined || id(value.agentId)))
        return refuse('"agentId" names the agent whose chat the panel was opened beside.')
      const args = parseArgs(value.args)
      if (!args.ok) return args
      return studioParams({
        extensionId: value.extensionId,
        panelId: value.panelId,
        workspaceId: value.workspaceId,
        ...(value.agentId === undefined ? {} : { agentId: value.agentId }),
        ...args.params,
      })
    },
  },
}
