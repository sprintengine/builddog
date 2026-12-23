// The components catalogue in its data form: an A2UI 1.0 catalogue document,
// written from the same table that checks a tree (catalog.ts), so that the
// document and the checker cannot disagree. A surface names this catalogue by
// its id, and every client that draws surfaces draws exactly this catalogue.
//
// The rules of the data form, beside each component's own props:
// - A component that holds text takes it as `text`; one that holds components
//   takes their ids, or one keyed template, as `children`.
// - Every component takes `visible`, a boolean that may be bound.
// - A callback prop of the tree form (`onPress`, `onChange`) is an A2UI
//   `Action`: an event for the worker, or a call of a function on the client.
// - A value control's value prop may be bound, and is then written locally as
//   the person edits it.
//
// The document is generated into `components.catalog.json` by the drift test
// in test/generated-reference.test.ts. Plain TypeScript with no dependencies.

import {
  COMPONENT_CATALOG,
  COMPONENT_CATALOG_VERSION,
  COMPONENT_COMMON_PROPS,
  COMPONENT_EDIT_PROP,
  COMPONENT_INLINE,
  COMPONENT_MENU_TRIGGERS,
  COMPONENT_SCHEMA_DEFS,
  COMPONENT_SLOT_CHILDREN,
  COMPONENT_SLOT_PARENT,
  type ComponentChildPolicy,
  type ComponentName,
  type JsonSchema,
  type PropSpec,
} from './catalog.js'

/** The one protocol version a surface is written in. */
export const SURFACE_PROTOCOL_VERSION = '1.0'

/**
 * The catalogue's id. A2UI matches a catalogue by its id alone, so the id
 * carries the catalogue's version: a surface written for another version
 * names another id.
 */
export const COMPONENT_CATALOG_ID = `builddog/catalog/${COMPONENT_CATALOG_VERSION}`

/** Where the A2UI common types live, as a catalogue document names them. */
const COMMON = 'common_types.json#/$defs/'

/**
 * The names that A2UI gives a component itself, or that the data form uses
 * for a component's content. No prop of a component may take one of them.
 */
const SURFACE_RESERVED_PROPS: ReadonlySet<string> = new Set([
  'id',
  'component',
  'text',
  'children',
  '@checks',
  '@catalogId',
  '@accessibility',
  '@metadata',
])

/**
 * The props whose tree-form name is one of A2UI's own, with the name that
 * each takes in the data form. A Lane's and a BoardCard's `id` names the
 * extension's lane or card, not the component, so in a surface it is
 * `laneId` or `cardId`, and it may be bound like any prop.
 */
const SURFACE_PROP_NAMES = {
  Lane: { id: 'laneId' },
  BoardCard: { id: 'cardId' },
} as const satisfies Partial<Record<ComponentName, Record<string, string>>>

/** A prop's name in the data form. */
export function surfacePropName(type: string, prop: string): string {
  const names: Record<string, string> | undefined = Object.hasOwn(SURFACE_PROP_NAMES, type)
    ? SURFACE_PROP_NAMES[type as keyof typeof SURFACE_PROP_NAMES]
    : undefined
  return names && Object.hasOwn(names, prop) ? names[prop]! : prop
}

/** A prop's tree-form name from its name in the data form, or null for a name that the component lacks there. */
export function treePropName(type: string, prop: string): string | null {
  if (SURFACE_RESERVED_PROPS.has(prop)) return null
  const names: Record<string, string> | undefined = Object.hasOwn(SURFACE_PROP_NAMES, type)
    ? SURFACE_PROP_NAMES[type as keyof typeof SURFACE_PROP_NAMES]
    : undefined
  if (!names) return prop
  for (const [tree, surface] of Object.entries(names)) if (surface === prop) return tree
  return Object.hasOwn(names, prop) ? null : prop
}

/** What a failing check does to a component that carries `@checks`. */
const SURFACE_CHECK_EFFECTS = {
  Button: 'disabled',
  IconButton: 'disabled',
  MenuItem: 'disabled',
  Input: 'invalid',
  Textarea: 'invalid',
  DateTimeInput: 'invalid',
} as const satisfies Partial<Record<ComponentName, 'disabled' | 'invalid'>>

export function surfaceCheckEffect(type: string): 'disabled' | 'invalid' | null {
  return Object.hasOwn(SURFACE_CHECK_EFFECTS, type)
    ? SURFACE_CHECK_EFFECTS[type as keyof typeof SURFACE_CHECK_EFFECTS]
    : null
}

/**
 * Overlays whose open state is the viewer's own data in the data form. Their
 * `open` is bound to a path under `/view`; the component writes it as the
 * person opens or closes it, and so do `set`, `toggle` and `clear`. Nothing
 * is sent either way. A Dialog and a Drawer must bind it, so that the window
 * can always close one, and their `onClose` is then optional. A Menu may bind
 * it; one that does not, and a context menu, keep it in the window.
 */
export const SURFACE_VIEW_STATE = {
  Dialog: { required: true, change: 'onClose' },
  Drawer: { required: true, change: 'onClose' },
  Menu: { required: false, change: 'onOpenChange' },
} as const satisfies Partial<Record<ComponentName, { required: boolean; change: string }>>

/** Where the viewer's own data lives: an overlay's `open` is bound below it. */
export const SURFACE_VIEW_PATH = '/view'

/** Whether a component holds text (`text`), components (`children`), both, or neither, by its child policy. */
export function surfaceContent(policy: ComponentChildPolicy): { text: boolean; children: boolean } {
  return {
    text: policy === 'text' || policy === 'inline',
    children: policy !== 'none' && policy !== 'text',
  }
}

type FunctionEntry = {
  description: string
  args: Record<string, JsonSchema>
  required: readonly string[]
  returnType: 'string' | 'number' | 'boolean' | 'validationResult' | 'void'
  requiresUserActivation?: true
}

const dynamicString = { $ref: `${COMMON}DynamicString` }
const dynamicNumber = { $ref: `${COMMON}DynamicNumber` }
const dynamicBoolean = { $ref: `${COMMON}DynamicBoolean` }
const dynamicValue = { $ref: `${COMMON}DynamicValue` }
/** A value that may be bound or computed, whose own form is `schema`: a cap that a bound value is held to as well. */
const dynamicCapped = (schema: JsonSchema): JsonSchema => ({
  oneOf: [schema, { $ref: `${COMMON}DataBinding` }, { $ref: `${COMMON}FunctionCall` }],
})
/** The most values that `and` and `or` take. */
const MAX_LOGIC_VALUES = 64
const dataPath = {
  type: 'string',
  description: 'A JSON Pointer into the data model; without a leading `/` it is relative to the template item.',
}

/**
 * The catalogue's functions. All of them run on the client that draws the
 * surface (`rendererOnly`). `set`, `toggle` and `clear` change that client's
 * own copy of the data model at once and send nothing; the worker reads the
 * values with the next action that names them. The checks, the logic and the
 * formats keep the argument names of the A2UI basic catalogue, so that a
 * surface written for it keeps its calls when it is mapped onto this one.
 */
export const SURFACE_FUNCTIONS: Readonly<Record<string, FunctionEntry>> = {
  set: {
    description: "Writes a value at a path in this viewer's own copy of the data model. Sends nothing.",
    args: { path: dataPath, value: dynamicValue },
    required: ['path', 'value'],
    returnType: 'void',
  },
  toggle: {
    description:
      "Flips the boolean at a path in this viewer's own copy of the data model; a missing value becomes true.",
    args: { path: dataPath },
    required: ['path'],
    returnType: 'void',
  },
  clear: {
    description: "Removes the value at a path in this viewer's own copy of the data model.",
    args: { path: dataPath },
    required: ['path'],
    returnType: 'void',
  },
  required: {
    description: 'Passes when the value is present: not null, not an empty string and not an empty list.',
    args: { value: dynamicValue },
    required: ['value'],
    returnType: 'validationResult',
  },
  regex: {
    description: 'Passes when the whole value matches the pattern.',
    args: { value: dynamicString, pattern: { type: 'string', maxLength: 256 } },
    required: ['value', 'pattern'],
    returnType: 'validationResult',
  },
  length: {
    description: "Passes when the value's length is within the bounds that are given.",
    args: { value: dynamicString, min: { type: 'integer', minimum: 0 }, max: { type: 'integer', minimum: 0 } },
    required: ['value'],
    returnType: 'validationResult',
  },
  numeric: {
    description: 'Passes when the value is a number within the bounds that are given.',
    args: { value: dynamicNumber, min: { type: 'number' }, max: { type: 'number' } },
    required: ['value'],
    returnType: 'validationResult',
  },
  email: {
    description: 'Passes when the value reads as an email address.',
    args: { value: dynamicString },
    required: ['value'],
    returnType: 'validationResult',
  },
  and: {
    description: 'True when every value is true.',
    args: { values: { type: 'array', items: dynamicBoolean, minItems: 1, maxItems: MAX_LOGIC_VALUES } },
    required: ['values'],
    returnType: 'boolean',
  },
  or: {
    description: 'True when any value is true.',
    args: { values: { type: 'array', items: dynamicBoolean, minItems: 1, maxItems: MAX_LOGIC_VALUES } },
    required: ['values'],
    returnType: 'boolean',
  },
  not: {
    description: 'The opposite of the value.',
    args: { value: dynamicBoolean },
    required: ['value'],
    returnType: 'boolean',
  },
  equals: {
    description:
      'True when the two values are the same: the same text, number or boolean, or objects and lists that hold the same values.',
    args: { a: dynamicValue, b: dynamicValue },
    required: ['a', 'b'],
    returnType: 'boolean',
  },
  includes: {
    description: 'True when the list holds an item that equals the value, as `equals` compares them.',
    args: { list: dynamicValue, value: dynamicValue },
    required: ['list', 'value'],
    returnType: 'boolean',
  },
  formatString: {
    description: 'The text with each `${path}` in it replaced by the value at that path.',
    args: { value: dynamicString },
    required: ['value'],
    returnType: 'string',
  },
  formatNumber: {
    description: "A number in the viewer's language, with the decimals and grouping that are given.",
    args: { value: dynamicNumber, decimals: dynamicNumber, grouping: dynamicBoolean },
    required: ['value'],
    returnType: 'string',
  },
  formatCurrency: {
    description: "An amount of a currency (an ISO 4217 code) in the viewer's language.",
    args: { value: dynamicNumber, currency: dynamicString, decimals: dynamicNumber, grouping: dynamicBoolean },
    required: ['value', 'currency'],
    returnType: 'string',
  },
  formatDate: {
    description:
      "A moment (milliseconds since 1970 UTC, or an ISO 8601 text) in the viewer's time zone, by a pattern of " +
      'the letters y, M, d, E, H, h, m, s and a, with literal text in single quotes. A pattern is at most 64 ' +
      'characters long and has at most 32 parts; a longer one formats nothing.',
    args: { value: dynamicValue, format: dynamicCapped({ type: 'string', maxLength: 64 }) },
    required: ['value', 'format'],
    returnType: 'string',
  },
  pluralize: {
    description: "The text for the number's plural category in the viewer's language; `other` when none fits.",
    args: {
      value: dynamicNumber,
      zero: dynamicString,
      one: dynamicString,
      two: dynamicString,
      few: dynamicString,
      many: dynamicString,
      other: dynamicString,
    },
    required: ['value', 'other'],
    returnType: 'string',
  },
  openUrl: {
    description: 'Opens an https, http or mailto address in the system browser. Only a press can run it.',
    args: { url: dynamicString },
    required: ['url'],
    returnType: 'void',
    requiresUserActivation: true,
  },
  openChat: {
    description:
      "Brings a chat to the front, by its agent id, in the viewer's window: a chat of `workspaceId` when it is given, " +
      "or else of the surface's workspace. A door is in no workspace, so a door names it. `item` takes the person to a " +
      'place in the chat: the id of a step, a call, a message, a turn or a lane, as the activity service names it. An ' +
      'item that the chat does not hold leaves the chat where it is, and the surface says so. Only a press can run it.',
    args: { id: dynamicString, workspaceId: dynamicString, item: dynamicString },
    required: ['id'],
    returnType: 'void',
    requiresUserActivation: true,
  },
  openFile: {
    description:
      "Brings a file to the front, by its path in its workspace, in the viewer's window, with its editor at a line and a " +
      'column (whole numbers from 1; a column only beside a line): a file of `workspaceId` when it is given, or else of ' +
      "the surface's workspace. A door is in no workspace, so a door names it. Only a press can run it.",
    args: { path: dynamicString, line: dynamicNumber, column: dynamicNumber, workspaceId: dynamicString },
    required: ['path'],
    returnType: 'void',
    requiresUserActivation: true,
  },
  quoteInChat: {
    description:
      'Brings a chat to the front and puts `text` in its message box as a quote, where the caret is, for the person to ' +
      'add to and send. What they had typed stays, and nothing is sent. The text is at most 8,000 characters, and the ' +
      'surface says so when it is longer. The chat is named as `openChat` names it. Only a press can run it.',
    args: { id: dynamicString, workspaceId: dynamicString, text: dynamicString },
    required: ['id', 'text'],
    returnType: 'void',
    requiresUserActivation: true,
  },
}

/**
 * A schema with each `{"type": "null"}` written as `{"const": null}`. The two
 * say the same, but the A2UI reader's schema loader reads a `null` type as
 * any value, so a nullable prop's own branch would also match a binding, and
 * `oneOf` would refuse the binding as matching twice.
 */
function nullAsConst(schema: JsonSchema): JsonSchema {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk)
    if (value === null || typeof value !== 'object') return value
    const entries = Object.entries(value)
    if (entries.some(([key, each]) => key === 'type' && each === 'null'))
      return Object.fromEntries([...entries.filter(([key]) => key !== 'type'), ['const', null]])
    return Object.fromEntries(entries.map(([key, each]) => [key, walk(each)]))
  }
  return walk(schema) as JsonSchema
}

/** A prop's schema in the data form: its value given as itself, bound, or computed. */
function dynamic(given: JsonSchema): JsonSchema {
  const schema = nullAsConst(given)
  const keys = Object.keys(schema)
  if (keys.length === 1 && schema.type === 'string') return dynamicString
  if (keys.length === 1 && schema.type === 'number') return dynamicNumber
  if (keys.length === 1 && schema.type === 'boolean') return dynamicBoolean
  return { oneOf: [schema, { $ref: `${COMMON}DataBinding` }, { $ref: `${COMMON}FunctionCall` }] }
}

function propSchema(spec: PropSpec): JsonSchema {
  return spec.action ? { $ref: `${COMMON}Action` } : dynamic(spec.parse.schema)
}

function allowedChildren(name: ComponentName, policy: ComponentChildPolicy): string[] | undefined {
  if (policy === 'inline') return [...COMPONENT_INLINE, ...(name === 'BoardCard' ? ['Menu'] : [])]
  if (policy === 'menu') return ['MenuItem', ...COMPONENT_MENU_TRIGGERS]
  if (Object.hasOwn(COMPONENT_SLOT_CHILDREN, policy))
    return [...COMPONENT_SLOT_CHILDREN[policy as keyof typeof COMPONENT_SLOT_CHILDREN]]
  return undefined
}

function componentDefinition(name: ComponentName): JsonSchema {
  const entry = COMPONENT_CATALOG[name]
  const content = surfaceContent(entry.children)
  const properties: Record<string, JsonSchema> = { component: { const: name } }
  const required = ['component']
  for (const [prop, spec] of Object.entries({ ...COMPONENT_COMMON_PROPS, ...entry.props } as Record<
    string,
    PropSpec
  >)) {
    if (prop === COMPONENT_EDIT_PROP) continue
    const named = surfacePropName(name, prop)
    if (SURFACE_RESERVED_PROPS.has(named))
      throw new Error(`${name}.${prop} takes a name that A2UI keeps for itself; give it a name in SURFACE_PROP_NAMES.`)
    const viewState = Object.hasOwn(SURFACE_VIEW_STATE, name)
      ? SURFACE_VIEW_STATE[name as keyof typeof SURFACE_VIEW_STATE]
      : undefined
    if (viewState && prop === 'open') {
      properties[named] = {
        $ref: `${COMMON}DataBinding`,
        description: `Whether it is open: a path under ${SURFACE_VIEW_PATH}, the viewer's own data, that the component writes as the person opens or closes it.`,
      }
      if (viewState.required) required.push(named)
      continue
    }
    properties[named] = propSchema(spec)
    if (spec.required && !(viewState && prop === viewState.change)) required.push(named)
  }
  if (content.text) properties.text = { ...dynamicString, description: 'The text that the component holds.' }
  if (content.children) properties.children = { $ref: '#/$defs/ChildList' }
  const children = allowedChildren(name, entry.children)
  const parent = (COMPONENT_SLOT_PARENT as Record<string, string>)[name]
  return {
    type: 'object',
    description: `Since catalogue ${entry.since}.`,
    allOf: [
      { $ref: `${COMMON}ComponentCommon` },
      ...(surfaceCheckEffect(name) ? [{ $ref: `${COMMON}Checkable` }] : []),
      { type: 'object', properties, required },
    ],
    unevaluatedProperties: false,
    ...(children ? { allowedChildren: children } : {}),
    ...(parent ? { allowedParents: [parent] } : {}),
  }
}

function functionDefinition(name: string, entry: FunctionEntry): JsonSchema {
  return {
    type: 'object',
    description: entry.description,
    returnType: entry.returnType,
    allowedCallers: 'rendererOnly',
    ...(entry.requiresUserActivation ? { requiresUserActivation: true } : {}),
    properties: {
      '@call': { const: name },
      args: {
        type: 'object',
        properties: entry.args,
        ...(entry.required.length > 0 ? { required: [...entry.required] } : {}),
        unevaluatedProperties: false,
      },
    },
    required: ['@call', 'args'],
    unevaluatedProperties: false,
  }
}

const INSTRUCTIONS = `Write a surface for this catalogue as a flat list of components by id, with one component whose id is \`root\`.

- A component that holds text takes it as \`text\`. A component that holds other components takes their ids as \`children\`, in order.
- A list drawn from the data model is a template: \`{"componentId": "row", "path": "/tasks", "key": "id"}\`. \`key\` is a path, relative to each item, whose value identifies the item; two items never share it. Paths inside the template are relative to the item.
- Every component takes \`visible\`, which may be bound: a component that is not visible is not drawn, and neither is what it holds.
- Bind a value with \`{"@path": "/form/title"}\`. A value control whose value is bound writes what the person types into the viewer's own copy of the data at once; the worker receives it with the next action whose context names it.
- \`set\`, \`toggle\` and \`clear\` change the viewer's own data and send nothing: use them for what only this viewer sees, under \`/view\`, such as which drawer is open.
- A Dialog's and a Drawer's \`open\` is bound to a path under \`/view\`, and so is a Menu's when it has one. Open one with \`set\` or \`toggle\`; the component writes the path itself as the person closes it. Their \`onClose\`, and a Menu's \`onOpenChange\`, is an event for the worker or absent, never a function call.
- A Board drawn from data moves a card in the viewer's copy at once and sends its \`onMove\` event once, on release, with the move as \`$event\`: the card's id, the lane it left, the lane it entered, its new index among the cards drawn there, and the card that it lands before (null for the end of the lane). Give the lanes and their cards from data through keyed templates, and bind a capped lane's \`count\` to its real count.
- An action that the worker must handle is an event: \`{"event": {"name": "task.move", "context": {"id": {"@path": "id"}}}}\`. Give it the values it needs in its context.
- A check that fails disables a button and marks an input as invalid; its message explains why.`

/** The catalogue as an A2UI 1.0 catalogue document. */
export function componentsCatalogDocument(): Record<string, unknown> {
  const names = Object.keys(COMPONENT_CATALOG) as ComponentName[]
  const functions = Object.keys(SURFACE_FUNCTIONS)
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    catalogId: COMPONENT_CATALOG_ID,
    protocolVersion: SURFACE_PROTOCOL_VERSION,
    title: 'BuildDog components',
    description:
      "BuildDog's components catalogue in A2UI form: the components that every BuildDog client draws with its own controls.",
    instructions: INSTRUCTIONS,
    components: Object.fromEntries(names.map((name) => [name, componentDefinition(name)])),
    functions: Object.fromEntries(
      functions.map((name) => [name, functionDefinition(name, SURFACE_FUNCTIONS[name] as FunctionEntry)]),
    ),
    $defs: {
      anyComponent: { oneOf: names.map((name) => ({ $ref: `#/components/${name}` })) },
      anyFunction: { oneOf: functions.map((name) => ({ $ref: `#/functions/${name}` })) },
      ChildList: {
        description: "A component's children: the ids of other components in order, or one keyed template.",
        oneOf: [
          { type: 'array', items: { $ref: `${COMMON}ComponentId` } },
          {
            type: 'object',
            description:
              'The component `componentId` drawn once for each item of the array at `path`. `key` is a path, relative to the item, whose value identifies the item.',
            properties: {
              componentId: { $ref: `${COMMON}ComponentId` },
              path: { type: 'string' },
              key: { type: 'string', minLength: 1 },
            },
            required: ['componentId', 'path', 'key'],
            additionalProperties: false,
          },
        ],
      },
      ...(nullAsConst(COMPONENT_SCHEMA_DEFS) as Record<string, JsonSchema>),
    },
  }
}
