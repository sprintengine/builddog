import { jsonValueProblem, type JsonValue } from '../../../packages/extension-sdk/src/json-value'
import type { JsonObject } from '../../../packages/extension-sdk/src/surfaces/model'
import { COMPONENT_CATALOG_ID } from '../../../packages/extension-sdk/src/components/surface-catalog'
import { isStudioAgentSurfaceId } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import {
  isRecord,
  toolError,
  toolSuccess,
  type McpToolRegistration,
  type McpToolResult,
} from '../../shared/modules/mcp-tools'
import { launchingAgentOf } from '../../main/agent-launch-notices'
import { beginGatewayWait } from '../tools/client-tool-gateway'
import { describeSurfaceComponent, surfaceComponentNames } from './agent-surface-catalog'
import { checkAgentSurface } from './agent-surface-check'
import {
  AGENT_SURFACE_MAX_PATCHES,
  type AgentSurfaceChange,
  type AgentSurfaceChat,
  type AgentSurfaceFailure,
  type AgentSurfaces,
} from './agent-surfaces'

// The tools that a chat's agent draws in its own chat with: `surface.show`,
// `surface.ask`, `surface.update`, `surface.close`, and `surface.check`, which
// checks a surface and describes the catalogue's components without showing
// anything. A surface is A2UI 1.0 for BuildDog's catalogue, kept on this
// server as a record of the chat (agent-surfaces.ts), and every client that
// follows the chat draws it with its own controls. Every server composes
// these, so an agent on a WSL distribution or an SSH machine draws in its
// chat there.

/** How long `surface.ask` waits by default, and at most, in seconds. */
export const SURFACE_ASK_WAIT_DEFAULT_S = 300
export const SURFACE_ASK_WAIT_MAX_S = 600
/** The most components that `surface.check` describes in one call. */
const MAX_DESCRIBED = 12

export type AgentSurfaceToolsDeps = { surfaces: AgentSurfaces }

const FORMAT =
  `A surface is A2UI 1.0 for BuildDog’s components catalogue (\`${COMPONENT_CATALOG_ID}\`): a flat list of components, each ` +
  '`{ "id": "go", "component": "Button", ...props }`, with one whose id is `root`. A component that holds text takes ' +
  '`text`; one that holds others takes `children`, their ids in order, or a template `{ "componentId": "row", ' +
  '"path": "/items", "key": "id" }` that draws `row` once for each item of the list at `path` (paths inside it are ' +
  'relative to the item, and `key` names the value that tells items apart). Bind a value to the data model with ' +
  '`{ "@path": "/form/env" }`: a bound Input, Textarea, Select, RadioGroup, Checkbox, Switch, Slider or ' +
  'DateTimeInput writes what the person enters into the data on their side. A press sends an action, ' +
  '`"onPress": { "event": { "name": "deploy", "context": { "env": { "@path": "/form/env" } } } }`, and you receive ' +
  'its name, its context and the pressed control’s text: put every value that you need in the context, and give ' +
  'no other prop (such as onChange) an event. Never ask for a password or a key in a surface: use secret.ask. A Dialog or Drawer opens from a path under `/view`. Components: ' +
  `${surfaceComponentNames().join(', ')}. surface.check lists a component’s props and checks a surface without ` +
  'showing it; an error names the component, the prop and what it takes.'

const SURFACE_ID_SCHEMA = {
  type: 'string',
  pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$',
  description: 'Your own name for the surface, unique in this chat, such as "deploy-plan".',
}
const COMPONENTS_SCHEMA = {
  type: 'array',
  minItems: 1,
  description: 'The flat list of components, with one whose id is "root".',
  items: {
    type: 'object',
    properties: { id: { type: 'string' }, component: { type: 'string' } },
    required: ['id', 'component'],
  },
}
const DATA_SCHEMA = { type: 'object', description: 'The data model that the components bind to.' }

const chatOf = (context: Parameters<McpToolRegistration['handler']>[1]): AgentSurfaceChat | null =>
  launchingAgentOf(context)

const failed = (failure: AgentSurfaceFailure): McpToolResult => toolError(failure.code, failure.message)

/** The components that a call gives, read for their shape; the reader checks the rest. */
function componentsOf(value: unknown): Record<string, unknown>[] | string {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((each) => isRecord(each) && typeof each.id === 'string' && typeof each.component === 'string')
  )
    return copy.server.agentSurfaces.componentsList
  const problem = jsonValueProblem(value, 'components')
  return problem ? `${problem}.` : (value as Record<string, unknown>[])
}

function dataOf(value: unknown): JsonObject | string {
  if (value === undefined) return {}
  if (!isRecord(value)) return copy.server.agentSurfaces.dataObject
  const problem = jsonValueProblem(value, 'data')
  return problem ? `${problem}.` : (value as JsonObject)
}

function patchesOf(value: unknown): AgentSurfaceChange['patches'] | string {
  if (value === undefined) return undefined
  if (
    !Array.isArray(value) ||
    value.length > AGENT_SURFACE_MAX_PATCHES ||
    !value.every((each) => isRecord(each) && typeof each.path === 'string')
  )
    return copy.server.agentSurfaces.patchesList
  const problem = jsonValueProblem(value, 'patches')
  if (problem) return `${problem}.`
  return (value as Array<{ path: string; value?: JsonValue | null }>).map((each) => ({
    path: each.path,
    // A null value removes, as it does in A2UI.
    ...(each.value === undefined || each.value === null ? {} : { value: each.value }),
  }))
}

/** A surface's id and its components and data, as a call that draws one gives them. */
function drawnOf(
  args: Record<string, unknown>,
): { surfaceId: string; components: Record<string, unknown>[]; data: JsonObject } | string {
  if (!isStudioAgentSurfaceId(args.surfaceId)) return copy.server.agentSurfaces.badId
  const components = componentsOf(args.components)
  if (typeof components === 'string') return components
  const data = dataOf(args.data)
  if (typeof data === 'string') return data
  return { surfaceId: args.surfaceId, components, data }
}

export function createAgentSurfaceTools(deps: AgentSurfaceToolsDeps): McpToolRegistration[] {
  const said = copy.server.agentSurfaces
  const { surfaces } = deps

  async function waitOn(chat: AgentSurfaceChat, surfaceId: string, seconds: number): Promise<McpToolResult> {
    const { waitMs, signal } = beginGatewayWait(seconds * 1000)
    const waited = await surfaces.wait(chat, surfaceId, waitMs, signal)
    if ('ok' in waited) return failed(waited)
    if (waited.kind === 'answered')
      return toolSuccess({
        ok: true,
        surfaceId,
        answered: true,
        action: waited.choice.action,
        context: waited.choice.context,
        pressed: waited.choice.label,
        ...(waited.choice.by ? { by: waited.choice.by } : {}),
        said: said.answeredNow,
      })
    if (waited.kind === 'closed')
      return toolSuccess({ ok: true, surfaceId, answered: false, said: said.closedUnanswered })
    return toolSuccess({ ok: true, surfaceId, answered: false, said: said.noAnswerYet })
  }

  return [
    {
      name: 'surface.show',
      description:
        'Draw a surface in this chat for the person: controls, lists, tables, forms, boards and the rest of ' +
        'BuildDog’s components, drawn the same in every window, on a paired machine and in a browser tab, and kept ' +
        'with the chat. Prefer it to a ```visual block when the person should act on it, or when it changes as you ' +
        'work. Each press on it reaches you as your next message, once your turn ends, with the action’s name and ' +
        'context. To wait for one answer now, use surface.ask; to change it later, surface.update; to stop it ' +
        'taking presses, surface.close. ' +
        FORMAT,
      inputSchema: {
        type: 'object',
        properties: { surfaceId: SURFACE_ID_SCHEMA, components: COMPONENTS_SCHEMA, data: DATA_SCHEMA },
        required: ['surfaceId', 'components'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const chat = chatOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        const drawn = drawnOf(args)
        if (typeof drawn === 'string') return toolError('invalid_arguments', drawn)
        const shown = await surfaces.show(chat, { ...drawn, mode: 'show' })
        if (!shown.ok) return failed(shown)
        return toolSuccess({
          ok: true,
          surfaceId: drawn.surfaceId,
          ...(shown.warnings.length > 0 ? { warnings: shown.warnings } : {}),
          said: said.shown,
        })
      },
    },
    {
      name: 'surface.ask',
      description:
        'Ask the person something with a surface in this chat, and wait for their answer: the surface’s buttons ' +
        'are the answers, and the first press answers it. The call returns the pressed action’s name, its context ' +
        'with the values that it names, and the pressed control’s text; the surface then keeps the choice and takes ' +
        'no more presses. Give `components` to draw a new surface; give only `surfaceId` to wait again on one that ' +
        `you asked with. It waits up to \`waitSeconds\` (${SURFACE_ASK_WAIT_DEFAULT_S} by default, at most ` +
        `${SURFACE_ASK_WAIT_MAX_S}), or less where your CLI would give the call up sooner, and then answers ` +
        '`answered: false`: ask again with only `surfaceId` to go on waiting. An answer that comes after you stopped ' +
        'waiting reaches you as your next message. ' +
        FORMAT,
      inputSchema: {
        type: 'object',
        properties: {
          surfaceId: SURFACE_ID_SCHEMA,
          components: COMPONENTS_SCHEMA,
          data: DATA_SCHEMA,
          waitSeconds: { type: 'integer', minimum: 1, maximum: SURFACE_ASK_WAIT_MAX_S },
        },
        required: ['surfaceId'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const chat = chatOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        if (!isStudioAgentSurfaceId(args.surfaceId)) return toolError('invalid_arguments', said.badId)
        const seconds =
          typeof args.waitSeconds === 'number' && Number.isInteger(args.waitSeconds) && args.waitSeconds > 0
            ? Math.min(args.waitSeconds, SURFACE_ASK_WAIT_MAX_S)
            : SURFACE_ASK_WAIT_DEFAULT_S
        if (args.components !== undefined) {
          const drawn = drawnOf(args)
          if (typeof drawn === 'string') return toolError('invalid_arguments', drawn)
          const shown = await surfaces.show(chat, { ...drawn, mode: 'ask' })
          if (!shown.ok) return failed(shown)
        }
        return waitOn(chat, args.surfaceId, seconds)
      },
    },
    {
      name: 'surface.update',
      description:
        'Change a surface that you drew in this chat, for everyone who sees it: `components` replaces each ' +
        'component of the same id and adds the new ones; `data` replaces the whole data model, or `patches` ' +
        'writes parts of it, each `{ path, value }` with a JSON Pointer, and no value removes what is at the path. ' +
        'The whole surface is checked again as BuildDog would draw it, and a change that would not draw is ' +
        'refused, leaving the surface as it was. A surface that was answered or closed can still be changed, to ' +
        'show what came of it.',
      inputSchema: {
        type: 'object',
        properties: {
          surfaceId: SURFACE_ID_SCHEMA,
          components: { ...COMPONENTS_SCHEMA, description: 'Components to replace by id, or to add.' },
          data: DATA_SCHEMA,
          patches: {
            type: 'array',
            maxItems: AGENT_SURFACE_MAX_PATCHES,
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, value: {} },
              required: ['path'],
              additionalProperties: false,
            },
          },
        },
        required: ['surfaceId'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const chat = chatOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        if (!isStudioAgentSurfaceId(args.surfaceId)) return toolError('invalid_arguments', said.badId)
        const change: AgentSurfaceChange = {}
        if (args.components !== undefined) {
          const components = componentsOf(args.components)
          if (typeof components === 'string') return toolError('invalid_arguments', components)
          change.components = components
        }
        if (args.data !== undefined) {
          const data = dataOf(args.data)
          if (typeof data === 'string') return toolError('invalid_arguments', data)
          change.data = data
        }
        const patches = patchesOf(args.patches)
        if (typeof patches === 'string') return toolError('invalid_arguments', patches)
        if (patches) change.patches = patches
        if (change.data && change.patches) return toolError('invalid_arguments', said.dataAndPatches)
        if (!change.components && !change.data && !change.patches)
          return toolError('invalid_arguments', said.nothingToUpdate)
        const updated = await surfaces.update(chat, args.surfaceId, change)
        if (!updated.ok) return failed(updated)
        return toolSuccess({
          ok: true,
          surfaceId: args.surfaceId,
          ...(updated.warnings.length > 0 ? { warnings: updated.warnings } : {}),
          said: said.updated,
        })
      },
    },
    {
      name: 'surface.close',
      description:
        'Close a surface that you drew in this chat: it stays in the chat, readable, and takes no more presses. ' +
        'A surface.ask that waits on it answers `answered: false`.',
      inputSchema: {
        type: 'object',
        properties: { surfaceId: SURFACE_ID_SCHEMA },
        required: ['surfaceId'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const chat = chatOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        if (!isStudioAgentSurfaceId(args.surfaceId)) return toolError('invalid_arguments', said.badId)
        const closed = await surfaces.close(chat, args.surfaceId)
        if (!closed.ok) return failed(closed)
        return toolSuccess({ ok: true, surfaceId: args.surfaceId, said: said.closedNow })
      },
    },
    {
      name: 'surface.check',
      description:
        'Check a surface without showing it, and learn the catalogue. `describe` lists the props of the components ' +
        'that it names, each with what it takes. `components` (with `data`) is drawn as every BuildDog client would ' +
        'draw it, and the answer is an outline of what is drawn and what the reader warned of, or the error that ' +
        'would refuse it: which component, which prop, and what it takes.',
      inputSchema: {
        type: 'object',
        properties: {
          describe: { type: 'array', maxItems: MAX_DESCRIBED, items: { type: 'string' } },
          components: COMPONENTS_SCHEMA,
          data: DATA_SCHEMA,
        },
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args) => {
        const described: Record<string, string[]> = {}
        const unknown: string[] = []
        if (args.describe !== undefined) {
          if (!Array.isArray(args.describe) || !args.describe.every((name) => typeof name === 'string'))
            return toolError('invalid_arguments', said.unknownComponent(String(args.describe)))
          for (const name of args.describe.slice(0, MAX_DESCRIBED) as string[]) {
            const props = describeSurfaceComponent(name)
            if (props) described[name] = props
            else unknown.push(said.unknownComponent(name))
          }
        }
        const answer: Record<string, unknown> = {
          ok: true,
          ...(Object.keys(described).length > 0 ? { components: described } : {}),
          ...(unknown.length > 0 ? { unknown } : {}),
        }
        if (args.components === undefined) return toolSuccess(answer)
        const components = componentsOf(args.components)
        if (typeof components === 'string') return toolError('invalid_arguments', components)
        const data = dataOf(args.data)
        if (typeof data === 'string') return toolError('invalid_arguments', data)
        const checked = await checkAgentSurface({ surfaceId: 'check', components, data })
        if (!checked.ok) return toolError('invalid_surface', checked.error)
        return toolSuccess({ ...answer, outline: checked.outline, warnings: checked.warnings, said: said.checked })
      },
    },
  ]
}
