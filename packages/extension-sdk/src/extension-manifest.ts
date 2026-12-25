// extension.json: what an extension is, what it adds to Studio, and the most
// authority it needs. One strict validator, used by the app, the
// `builddog-extension` CLI and the templates, so an author and Studio
// cannot disagree about a manifest.
//
// The field table below is the single description of the format: the
// validator walks it, `extensionManifestJsonSchema()` turns it into the JSON
// Schema the SDK ships (`extension.schema.json`), and
// `extensionManifestReference()` into the reference in guide/manifest.md. The
// schema covers shape, for editors; the validator is authoritative for the
// rules a schema cannot say cheaply (tiers, references between points,
// permissions a point needs).
// Unknown keys are refused at every level, so nothing can be smuggled past the
// install review by a key Studio does not read. Pure (no Node or DOM APIs).

import {
  EXTENSION_TIERS,
  nodeJsonSchema,
  referenceRows,
  tierRank,
  validateNode,
  type ExtensionTier,
  type FieldSpec,
  type JsonSchema,
  type ManifestIssue,
  type ObjectNode,
  type SchemaNode,
} from './manifest-schema.js'
import { isRecord } from './values.js'
import { SCOPE_NAME_RE } from './content-syntaxes.js'
import { EXTENSION_PERMISSIONS, type ExtensionPermission } from './permissions.js'
import {
  EXTENSION_HOOK_ON_ERROR,
  EXTENSION_HOOK_POINTS,
  EXTENSION_HOOK_TIME_LIMIT_MS,
  type ExtensionHookOnError,
  type ExtensionHookPoint,
} from './hooks.js'
import { EXTENSION_EVENTS, EXTENSION_EVENTS_MAX, EXTENSION_EVENT_SPECS, type ExtensionEventName } from './events.js'
import { MODULE_METHOD_MAX_CHARS } from './methods.js'
import { HIDDEN_PAGE_MAX_BYTES } from './hidden-pages.js'
import {
  SPEECH_CONTEXT_MAX_CHARS,
  SPEECH_LANGUAGE_RE,
  SPEECH_POLISH_TIMEOUT_MS,
  SPEECH_TRANSCRIBE_TIMEOUT_MS,
} from './speech.js'
import {
  USAGE_LIMITS_READ_TIMEOUT_MS,
  USAGE_LIMITS_REFRESH_DEFAULT_SECONDS,
  USAGE_LIMITS_REFRESH_MAX_SECONDS,
  USAGE_LIMITS_REFRESH_MIN_SECONDS,
  USAGE_LIMITS_RUNTIMES,
  type UsageLimitsRuntime,
} from './usage-limits-provider.js'
import {
  EXTENSION_PATH_TOKEN,
  agentEndpointUrlProblem,
  extensionPathUseProblem,
  mcpCommandProblem,
  mcpServerUrlProblem,
  providerPathProblem,
  AGENT_CONTEXT_MATCH_TOKEN,
} from './agent-contributions.js'
import {
  DOOR_MERGE_MAX_PATHS,
  DOOR_MERGE_MAX_ROWS,
  DOOR_MERGE_ROW_MAX_CHARS,
  DOOR_MERGE_PATH_MAX_CHARS,
  doorMergePathProblem,
  type ExtensionDoorMerge,
} from './door-merge.js'

export { EXTENSION_TIERS, type ExtensionTier, type ManifestIssue } from './manifest-schema.js'

/** The manifest's file name, at the extension's root. */
export const EXTENSION_MANIFEST_FILENAME = 'extension.json'

/** The detached signature `builddog-extension sign` writes beside the manifest. */
export const EXTENSION_SIGNATURE_FILENAME = 'extension.sig'

/** The first Studio that reads extension.json. */
export const EXTENSION_MANIFEST_SINCE = '0.13.0'

/**
 * The newest `since` this Studio reads. An extension whose `engines.studio`
 * asks for more is refused by name rather than loaded half-understood.
 */
export const BUILDDOG_EXTENSION_VERSION = '0.15.0'

const V1 = EXTENSION_MANIFEST_SINCE
/** The BuildDog that first merges a door across machines (a door's `merge`). */
const V0_14 = '0.14.0'
/** The BuildDog that first joins a frame door's sidebar across machines (a door's `sidebarFromWorker`). */
const V0_15 = '0.15.0'

// ── Vocabularies ────────────────────────────────────────────────────────────

/** Icons a contribution may name; Studio draws them with its own glyphs. Grows additively. */
export const EXTENSION_ICONS = [
  'extension',
  'chat',
  'branch',
  'folder',
  'schedule',
  'spark',
  'lock',
  'settings',
  'check',
  'warning',
  'copy',
  'notes',
] as const
export type ExtensionIcon = (typeof EXTENSION_ICONS)[number]

/**
 * Studio's own commands a declarative command may run, and (all but two) a
 * worker command may run in place of (`replaces`): one list. Closed, so an
 * extension can only alias what Studio offers people anyway; each id is a
 * command in the app's command registry (a test holds them to it), fired by
 * the person from its shortcut, the palette or a menu.
 */
export const EXTENSION_COMMAND_ACTIONS = [
  'app.settings.open',
  'commandPalette.open',
  'search.everywhere',
  'search.goToFile',
  'chat.new',
  'workspace.history.back',
  'workspace.history.forward',
  'workspace.sidebar.toggle',
  'pane.toggle',
  'panel.files.toggle',
  'panel.editor.toggle',
  'panel.git.toggle',
  'git.refresh',
  'git.fetch',
  'terminal.new',
  'usage.show',
] as const
export type ExtensionCommandAction = (typeof EXTENSION_COMMAND_ACTIONS)[number]

/**
 * The command actions no extension may run in place of: Settings, where the
 * person switches a replacement off, and the palette, where they find
 * Settings and every other action. A replacement of either could leave the
 * person with no way back to the switch.
 */
export const EXTENSION_UNREPLACEABLE_ACTIONS = ['app.settings.open', 'commandPalette.open'] as const

export type ExtensionReplaceableAction = Exclude<
  ExtensionCommandAction,
  (typeof EXTENSION_UNREPLACEABLE_ACTIONS)[number]
>

/**
 * Studio's own actions a worker command may take over (`replaces`): every
 * command action but the two that lead back to the switch
 * (`EXTENSION_UNREPLACEABLE_ACTIONS`). Studio's own runs when the extension
 * fails or is slow, so an extension costs a moment, not the person's work.
 */
export const EXTENSION_REPLACEABLE_ACTIONS: readonly ExtensionReplaceableAction[] = EXTENSION_COMMAND_ACTIONS.filter(
  (action): action is ExtensionReplaceableAction =>
    !(EXTENSION_UNREPLACEABLE_ACTIONS as readonly string[]).includes(action),
)

/** Where a menu item may appear. */
export const EXTENSION_MENU_PLACES = ['file', 'notification'] as const
export type ExtensionMenuPlace = (typeof EXTENSION_MENU_PLACES)[number]

/** Whether a custom editor opens its files by default, or is offered under Open with. */
export const EXTENSION_EDITOR_PRIORITIES = ['default', 'option'] as const
export type ExtensionEditorPriority = (typeof EXTENSION_EDITOR_PRIORITIES)[number]

/** What a custom editor is handed: the file as text, or its raw bytes. */
export const EXTENSION_EDITOR_CONTENT_KINDS = ['text', 'bytes'] as const
export type ExtensionEditorContentKind = (typeof EXTENSION_EDITOR_CONTENT_KINDS)[number]

/** Contribution points held for later formats: each must be empty for now. */
export const EXTENSION_RESERVED_POINTS: Readonly<Record<string, string>> = {
  terminalThemes: 'terminal color themes',
  iconThemes: 'file icon themes',
  fonts: 'font families',
  snippets: 'editor snippets',
  newFiles: 'new file templates',
  sidecars: 'background processes',
  agentProviders: 'agent providers run by an extension’s own code',
}

/** The most a contributed skill's SKILL.md may hold. */
export const SKILL_FILE_MAX_BYTES = 256 * 1024
/** The most files a contributed skill's folder may hold. */
export const SKILL_FOLDER_MAX_FILES = 256
/** The most a contributed agent context file may hold. */
export const AGENT_CONTEXT_FILE_MAX_BYTES = 4 * 1024
/** The most a door's rail glyph (`railIcon`) may hold. */
export const DOOR_RAIL_ICON_MAX_BYTES = 32 * 1024

/**
 * What is wrong with the text of a door's rail glyph, or null. It has to be
 * an SVG image: BuildDog draws it as a picture, never as markup in the page,
 * so this only checks that it is one.
 */
export function railIconProblem(text: string): string | null {
  if (text.includes('\0')) return 'is not an SVG image: it holds binary data.'
  return /<svg[\s>]/i.test(text) ? null : 'is not an SVG image: it holds no <svg> element.'
}

// ── Field rules ─────────────────────────────────────────────────────────────

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const COMMAND_ID_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/
// A numeric prerelease identifier has no leading zero (`1.0.0-01` is not semver).
const SEMVER_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const ENGINE_RE = /^>=(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const MCP_TOOL_RE = /^[a-z][a-z0-9_]*$/
// C0 and C1 controls, and the bidirectional overrides that make text read
// differently from what it is.
const UNSAFE_TEXT_RE = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/u
const WINDOWS_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

/** Whether a manifest path stays inside the extension on every platform. */
export function isSafeExtensionPath(value: string): boolean {
  if (value.length === 0 || value.length > 1024) return false
  if (value.startsWith('/') || value.includes('\\') || value.includes(':') || value.includes('\0')) return false
  return value
    .split('/')
    .every(
      (segment) =>
        segment.length > 0 &&
        segment !== '.' &&
        segment !== '..' &&
        !WINDOWS_DEVICE_RE.test(segment) &&
        !/[<>"|?*]/.test(segment) &&
        !segment.endsWith('.') &&
        !segment.endsWith(' '),
    )
}

function idCheck(value: string): string | null {
  return value === 'constructor' || value === 'prototype' ? 'must not be a reserved name.' : null
}

const idNode = (): SchemaNode => ({
  kind: 'string',
  min: 1,
  max: 63,
  pattern: ID_RE,
  patternMessage: 'must be kebab-case: a–z, 0–9 and single dashes.',
  check: idCheck,
})

/** The name of a method that the worker serves with `registerMethods` (`isModuleMethodName`). */
const methodNameNode = (): SchemaNode => ({
  kind: 'string',
  min: 1,
  max: MODULE_METHOD_MAX_CHARS,
  pattern: /^[a-z][a-zA-Z0-9.-]*$/,
  patternMessage: 'must name a worker method: a lower-case letter, then letters, digits, dots and dashes.',
})

const displayText = (max: number, min = 1): SchemaNode => ({
  kind: 'string',
  min,
  max,
  check: (value) => (UNSAFE_TEXT_RE.test(value) ? 'must not hold control or text-direction characters.' : null),
})

// What JSON Schema can say of a safe path: relative, `/` between folders, no
// `.` or `..` segment, no empty segment, no backslash, colon or control
// character. Device names stay the validator's.
const SAFE_PATH_SCHEMA = String.raw`^(?!/)(?!.*(?:^|/)\.{1,2}(?:/|$))(?!.*//)[^\\:<>"|?*\u0000-\u001f]+`

// A suffix as the validator compares it, whatever its case: `.png` is
// `\.[Pp][Nn][Gg]`.
function caselessSuffix(extension: string): string {
  return [...extension]
    .map((char) => (char === '.' ? '\\.' : /[a-z]/.test(char) ? `[${char.toUpperCase()}${char}]` : char))
    .join('')
}

/** A path in the project that an agent runs in, held to the same rules as a path in the extension. */
const projectPathNode = (): SchemaNode => ({
  kind: 'string',
  min: 1,
  max: 1024,
  schemaPattern: `${SAFE_PATH_SCHEMA}$`,
  check: (value) =>
    isSafeExtensionPath(value)
      ? null
      : 'must be a relative path inside the project, with / between folders and no "..", device names or drive letters.',
})

const pathNode = (extensions?: readonly string[]): SchemaNode => ({
  kind: 'string',
  min: 1,
  max: 1024,
  schemaPattern: `${SAFE_PATH_SCHEMA}${extensions ? `(?:${extensions.map(caselessSuffix).join('|')})` : ''}$`,
  check: (value) => {
    if (!isSafeExtensionPath(value)) {
      return 'must be a relative path inside the extension, with / between folders and no "..", device names or drive letters.'
    }
    if (extensions && !extensions.some((extension) => value.toLowerCase().endsWith(extension))) {
      return `must end in ${extensions.join(', ')}.`
    }
    return null
  },
})

const httpsUrl = (): SchemaNode => ({
  kind: 'string',
  min: 1,
  max: 2048,
  pattern: /^https:\/\/[^\s]+$/,
  patternMessage: 'must be an https:// URL.',
})

const IMAGE_EXTENSIONS = ['.png', '.svg', '.jpg', '.jpeg', '.webp'] as const
// TypeScript loads as written: Studio strips its types (source-hooks.ts, source-modules.ts).
const SCRIPT_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'] as const
const UI_ENTRY_EXTENSIONS = ['.js', '.mjs', '.ts', '.mts', '.tsx', '.jsx'] as const

const iconField = (doc: string): FieldSpec => ({
  node: { kind: 'string', max: 32, enum: EXTENSION_ICONS },
  doc: `${doc} Defaults to \`extension\`.`,
  since: V1,
  example: 'notes',
})

// Where a frame is drawn, as the entry's doc says it.
const FRAME_WHERE =
  'It runs in a frame in a desktop window and in a browser tab, each drawing the extensions of the machine that it belongs to. The phone does not show it.'

const surfaceObject = (title: string, entryDoc: string, where = FRAME_WHERE): ObjectNode => ({
  kind: 'object',
  title,
  fields: {
    id: { node: idNode(), required: true, doc: 'Id, unique within this point.', since: V1, example: 'notes' },
    title: { node: displayText(64), required: true, doc: 'What BuildDog calls it.', since: V1, example: 'Notes' },
    icon: iconField('Glyph beside the title.'),
    entry: {
      node: pathNode(UI_ENTRY_EXTENSIONS),
      required: true,
      doc: `${entryDoc} A module (\`.js\`, \`.mjs\`, or \`.ts\`, \`.mts\`, \`.tsx\`, \`.jsx\` loaded as written) whose \`mount(root, studio)\` draws into \`root\` and may return a cleanup function; it imports only its own files, by relative paths. ${where}`,
      since: V1,
      example: 'dist/notes.js',
    },
  },
})

/**
 * How a panel is drawn: `surface` (Studio's controls, from the layout and
 * data that its worker sends, in the desktop window, a paired window, a
 * browser tab and the phone) or `html` (its own page in a
 * frame, in a desktop window or a browser tab).
 */
export const EXTENSION_PANEL_UIS = ['html', 'surface'] as const
export type ExtensionPanelUi = (typeof EXTENSION_PANEL_UIS)[number]

// One path that a door's `merge` names: a JSON Pointer whose last segment
// alone may be `*`. The pattern says what a pattern can, and the validator
// also refuses a path through __proto__, constructor or prototype.
const MERGE_SEGMENT_SCHEMA = '(?:[^/*~]|~[01])+'
const doorMergePaths = (): SchemaNode => ({
  kind: 'array',
  max: DOOR_MERGE_MAX_PATHS,
  items: {
    kind: 'string',
    min: 1,
    max: DOOR_MERGE_PATH_MAX_CHARS,
    schemaPattern: `^(?:/${MERGE_SEGMENT_SCHEMA})*/(?:${MERGE_SEGMENT_SCHEMA}|\\*)$`,
    check: doorMergePathProblem,
  },
  unique: { key: (item) => String(item), label: 'path' },
})

const doorMergeObject = (): ObjectNode => ({
  kind: 'object',
  title: 'DoorMerge',
  fields: {
    lists: {
      node: doorMergePaths(),
      doc: 'The lists whose items the client joins from every server, such as `/lanes/*` or `/projects`. Each names a list that a template (`each(path, key, …)`) draws, outside the items of any other joined list. Every item is drawn against its own server’s data and `/view`, and a press inside it goes to its own server.',
      since: V0_14,
      example: ['/lanes/*', '/projects'],
    },
    sum: {
      node: doorMergePaths(),
      doc: "The numbers that the client adds up across servers, such as `/view/counts/*`. Each names a number that is bound directly to a prop, such as a Lane’s `count: bind('/view/counts/todo')`, or to a Text’s `text`.",
      since: V0_14,
      example: ['/view/counts/*'],
    },
    rows: {
      node: {
        kind: 'array',
        max: DOOR_MERGE_MAX_ROWS,
        items: { kind: 'string', min: 1, max: DOOR_MERGE_ROW_MAX_CHARS },
        unique: { key: (item) => String(item), label: 'row id' },
      },
      doc: 'The ids of the sidebar rows that belong to the whole door, such as an “All projects” row whose id is `*`. The client shows such a row once, and choosing it chooses it on every server. Every other row belongs to the machine that lists it, even when another machine lists a row with the same id: the client shows it under the machine’s name, and choosing it shows that machine’s surface alone. The client keeps every server on the row that the person chose.',
      since: V0_14,
      example: ['*'],
    },
  },
  // An empty merge says nothing, so it is refused as a likely typo.
  schemaAllOf: [
    {
      anyOf: [
        { required: ['lists'], properties: { lists: { minItems: 1 } } },
        { required: ['sum'], properties: { sum: { minItems: 1 } } },
      ],
    },
  ],
})

// A door may also ask for a glyph on the app rail, which opens it.
const doorObject = (): ObjectNode => {
  const surface = surfaceObject(
    'DoorContribution',
    'What the door draws when it is open.',
    'It runs in a frame in a desktop window, in a browser tab and on the phone, each drawing the doors of the machine that it belongs to (the phone, those of the desktop that it is paired with).',
  )
  return {
    ...surface,
    fields: {
      ...surface.fields,
      entry: {
        ...surface.fields.entry!,
        required: false,
        doc: 'For a door with `ui` `html`: what the door draws when it is open. A module (`.js`, `.mjs`, or `.ts`, `.mts`, `.tsx`, `.jsx` loaded as written) that imports only its own files, by relative paths, and exports `mount(root, studio)`, which draws into `root` and may return a cleanup function. It runs in a frame in a desktop window, in a browser tab and on the phone, each drawing the doors of the machine that it belongs to (the phone, those of the desktop that it is paired with). A door with `ui` `surface` has none.',
      },
      ui: {
        node: { kind: 'string', max: 16, enum: EXTENSION_PANEL_UIS },
        doc: 'How the door is drawn. `surface`: the extension’s worker (`main`) defines the door with `definePanel` from `@builddog/extension-sdk/surfaces` and hands it to `host.registerPanels`, as it does a surface panel, and BuildDog draws it with its own controls, full window, in the desktop window, a paired window, a browser tab and natively on the phone. A surface door has no `entry`, and no panel of the extension has its id. `html` (the default): its entry draws its own page in a sandboxed frame.',
        since: V1,
        example: 'surface',
      },
      railIcon: {
        node: pathNode(['.svg']),
        doc: `An SVG image in the extension, at most ${DOOR_RAIL_ICON_MAX_BYTES / 1024} KiB, that stands on the app rail at the window’s left edge, below BuildDog’s own glyphs. Clicking it opens the door, and the door’s \`title\` is its name. An image in one colour, with a \`fill\` on its \`<svg>\`, takes the ink of BuildDog’s own glyphs, and one with more colours keeps them. BuildDog draws it as a picture, so its scripts, event handlers and links do nothing. A door without one has no glyph on the rail.`,
        since: V1,
        example: 'assets/rail.svg',
      },
      sidebar: {
        node: { kind: 'boolean' },
        doc: "The door lists its own navigation in the sidebar at the window’s left, where the chats are listed, while it is open, as Settings lists its pages there. BuildDog hands the sidebar to the door as soon as it opens, with the list that the door set last. A frame door sets its rows with `studio.nav.set` and hears them pressed with `studio.on('nav.select')`. A surface door keeps its rows in its shared model at `/nav`, and its worker hears them pressed as the actions `nav.select`, `nav.create` and `nav.menu`. Without it, the sidebar keeps the chats beside the door.",
        since: V1,
        example: true,
      },
      merge: {
        node: doorMergeObject(),
        doc: `For a door with \`ui\` \`surface\`: how a client merges the door when the extension is installed on several machines. A client shows one door for each extension, and it draws the layout that the lead server sends, which is the client’s own machine when it has the extension and otherwise the first one that answers. Each path is a JSON Pointer into the door’s data, and only its last segment may be \`*\`, which stands for any one key, as in \`/lanes/*\`. A path in \`lists\` names a list that a template (\`each(path, key, …)\`) draws, outside the items of any other joined list. The client joins its items from every server, draws each item against its own server’s data and \`/view\`, and sends a press inside an item to that item’s server. A path in \`sum\` names a number that is bound directly to a prop, such as a Lane’s \`count\`, or to a Text’s \`text\`, and the client adds it up across servers. A press outside every joined item belongs to the whole door and goes to every server. Give at least one path, and at most ${DOOR_MERGE_MAX_PATHS} in each list. Without \`merge\`, the door is still one door: its sidebar lists each machine’s rows under the machine’s name, and choosing a row draws that machine’s surface.`,
        since: V0_14,
        example: { lists: ['/lanes/*', '/projects'], sum: ['/view/counts/*'] },
      },
      sidebarFromWorker: {
        node: { kind: 'boolean' },
        doc: 'For a door with `ui` `html` and `sidebar`: the extension’s worker (`main`) sets the door’s sidebar list with `studio.setDoorNav(door, nav)`, and the page does not. BuildDog keeps the last list that the worker set, and every client reads it without loading the page. When the extension is installed on several machines, a client shows one door, and its sidebar joins every machine’s rows, each machine’s under the machine’s name. Choosing a row draws that machine’s page and tells it `nav.select`. The page may still call `studio.nav.set` or `studio.nav.select` to say which row it shows, and the client follows it, but its rows come from the worker alone. Run the worker in the background (`background: true`), so that it sets the list when BuildDog starts.',
        since: V0_15,
        example: true,
      },
    },
    schemaAllOf: [
      // A surface door has no entry; every other door has one.
      {
        if: { properties: { ui: { const: 'surface' } }, required: ['ui'] },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's own keyword, never awaited
        then: { not: { required: ['entry'] } },
        else: { required: ['entry'] },
      },
      // Only a surface door is merged: a client cannot merge a frame.
      {
        if: { required: ['merge'] },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's own keyword, never awaited
        then: { properties: { ui: { const: 'surface' } }, required: ['ui'] },
      },
      // Only a frame door's worker sets its list: a surface door keeps it in its model at `/nav`.
      {
        if: { properties: { sidebarFromWorker: { const: true } }, required: ['sidebarFromWorker'] },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's own keyword, never awaited
        then: {
          properties: { ui: { not: { const: 'surface' } }, sidebar: { const: true } },
          required: ['sidebar'],
        },
      },
    ],
  }
}

const panelObject = (): ObjectNode => {
  const surface = surfaceObject('PanelContribution', 'What the panel draws, as a tab in a workspace’s pane.')
  return {
    ...surface,
    fields: {
      ...surface.fields,
      entry: {
        ...surface.fields.entry!,
        required: false,
        doc: 'For a panel with `ui` `html`: what the panel draws, as a tab in a workspace’s pane. A module (`.js`, `.mjs`, or `.ts`, `.mts`, `.tsx`, `.jsx` loaded as written) that imports only its own files, by relative paths, and exports `mount(root, studio)`, which draws into `root` and may return a cleanup function. A panel with `ui` `surface` has none.',
      },
      ui: {
        node: { kind: 'string', max: 16, enum: EXTENSION_PANEL_UIS },
        doc: 'How the panel is drawn. `surface`: the extension’s worker (`main`) defines the panel with `definePanel` from `@builddog/extension-sdk/surfaces` and hands it to `host.registerPanels`; it sends the panel’s layout and data, and BuildDog draws them with its own controls. The desktop window, a paired window, a browser tab and the phone draw a surface panel. A surface panel has no `entry`. `html` (the default): its entry draws its own page in a sandboxed frame, which a desktop window and a browser tab draw, and the phone does not.',
        since: V1,
        example: 'surface',
      },
    },
    // A surface panel has no entry; every other panel has one.
    schemaAllOf: [
      {
        if: { properties: { ui: { const: 'surface' } }, required: ['ui'] },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's own keyword, never awaited
        then: { not: { required: ['entry'] } },
        else: { required: ['entry'] },
      },
    ],
  }
}

const byId = { key: (item: unknown) => String((item as { id: string }).id), label: 'id' }

const KEYBINDING_MODIFIERS = new Set([
  'mod',
  'primary',
  'cmd',
  'command',
  'ctrl',
  'control',
  'alt',
  'option',
  'opt',
  'meta',
  'super',
  'win',
  'shift',
])
const KEYBINDING_NAMED_KEYS = new Set([
  'enter',
  'escape',
  'esc',
  'tab',
  'space',
  'backspace',
  'delete',
  'insert',
  'home',
  'end',
  'pageup',
  'pagedown',
  'up',
  'down',
  'left',
  'right',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
])
const FUNCTION_KEY_RE = /^f(?:[1-9]|1\d|2[0-4])$/

/**
 * Why a key chord is not one Studio binds, or null: modifiers and one key
 * joined by `+`, such as `Mod+Shift+K`, with at least one modifier other than
 * Shift unless the key is a function key. `Mod` is Cmd on macOS and Ctrl
 * elsewhere.
 */
export function keybindingProblem(value: string): string | null {
  const parts = value.split('+').map((part) => part.trim())
  if (value.endsWith('+')) parts.splice(-2, 2, '+')
  const key = parts.pop() ?? ''
  const modifiers = parts.map((part) => part.toLowerCase())
  if (modifiers.some((modifier) => !KEYBINDING_MODIFIERS.has(modifier)))
    return 'names a modifier BuildDog does not know: use Mod, Ctrl, Alt, Shift or Meta.'
  if (new Set(modifiers).size !== modifiers.length) return 'names a modifier twice.'
  const lower = key.toLowerCase()
  const isFunction = FUNCTION_KEY_RE.test(lower)
  if (!(isFunction || KEYBINDING_NAMED_KEYS.has(lower) || (/^\S$/u.test(key) && !UNSAFE_TEXT_RE.test(key))))
    return 'must end in one key: a character, a function key (F1–F24) or a named key such as Enter.'
  if (!isFunction && !modifiers.some((modifier) => modifier !== 'shift'))
    return 'needs a modifier other than Shift (Mod, Ctrl, Alt or Meta), so typing never runs it.'
  if (isReservedChord(modifiers, lower))
    return 'is a key the system or the browser keeps (copy, paste, undo, close, reload and their like), so BuildDog does not let an extension take it.'
  return null
}

// The command modifier, whatever it is called: on macOS Cmd, elsewhere Ctrl,
// and a chord on either is the platform's.
const PRIMARY_MODIFIERS = new Set(['mod', 'primary', 'cmd', 'command', 'ctrl', 'control', 'meta', 'super', 'win'])
// Keys the platform, the window or the browser own under the command
// modifier alone: clipboard and selection, undo and redo, find, print, save,
// and the window's and tab's own (quit, close, hide, minimise, reload, new,
// open tab, address bar). Taken by an extension they would stop doing what
// every app does with them, with no prompt to say so.
const RESERVED_PRIMARY_KEYS = new Set([
  'a',
  'c',
  'v',
  'x',
  'z',
  'y',
  'f',
  'g',
  'p',
  's',
  'q',
  'w',
  'h',
  'm',
  'r',
  't',
  'n',
  'l',
  'o',
  '+',
  '-',
  '=',
  '0',
])
// The same with Shift: redo, reopen a closed tab, a new private window, a hard reload.
const RESERVED_PRIMARY_SHIFT_KEYS = new Set(['z', 't', 'n', 'r', 'w', 'g'])
// Function keys a browser or the system keep, with any modifier: reload,
// full screen and developer tools; and Alt+F4's close.
const RESERVED_FUNCTION_KEYS = new Set(['f5', 'f11', 'f12'])

/** Whether a chord is one the platform or the browser keeps. */
function isReservedChord(modifiers: readonly string[], key: string): boolean {
  const primary = modifiers.filter((modifier) => PRIMARY_MODIFIERS.has(modifier))
  const shift = modifiers.includes('shift')
  const alt = modifiers.some((modifier) => modifier === 'alt' || modifier === 'option' || modifier === 'opt')
  if (RESERVED_FUNCTION_KEYS.has(key)) return true
  if (key === 'f4' && alt) return true
  // Developer tools and the console.
  if (primary.length === 1 && alt && (key === 'i' || key === 'j')) return true
  if (primary.length === 0 || alt) return false
  if (primary.length === 1 && !shift) return RESERVED_PRIMARY_KEYS.has(key)
  if (primary.length === 1 && shift) return RESERVED_PRIMARY_SHIFT_KEYS.has(key)
  return false
}

// A command id of the extension's own (lower case), or one of Studio's
// actions, some of which are camel-cased (`commandPalette.open`).
const COMMAND_REF_RE = /^[a-z][A-Za-z0-9]*(?:[.-][A-Za-z0-9]+)*$/

const commandRef = (doc: string): FieldSpec => ({
  node: {
    kind: 'string',
    min: 1,
    max: 100,
    pattern: COMMAND_REF_RE,
    patternMessage: 'must be a command id: words joined by dots or dashes.',
  },
  doc: `${doc} Either a command this extension contributes in \`contributes.commands\`, or one of BuildDog’s own command actions (listed below), which a content extension may bind without any code.`,
  since: V1,
  example: 'panel.git.toggle',
})

/** The types a declared setting may have. */
export const EXTENSION_SETTING_TYPES = ['string', 'number', 'integer', 'boolean'] as const
export type ExtensionSettingType = (typeof EXTENSION_SETTING_TYPES)[number]
const SETTING_KEY_RE = /^[A-Za-z][A-Za-z0-9_.-]*$/
const FILE_SUFFIX_RE = /^\.[A-Za-z0-9_+-][A-Za-z0-9_.+-]*$/
const PORTABLE_NAME_RE = /^[^<>:"/\\|?*\u0000-\u001f]+$/

const CONTRIBUTES: ObjectNode = {
  kind: 'object',
  fields: {
    commands: {
      node: {
        kind: 'array',
        max: 256,
        unique: byId,
        items: {
          kind: 'object',
          title: 'CommandContribution',
          fields: {
            id: {
              node: {
                kind: 'string',
                min: 1,
                max: 100,
                pattern: COMMAND_ID_RE,
                patternMessage: 'must be lower-case words joined by dots or dashes.',
              },
              required: true,
              doc: 'Command id, unique among this extension’s commands. Without `action`, running the command calls the worker method of this name (`registerMethods`, access `operate`).',
              since: V1,
              example: 'notes.clear',
            },
            title: {
              node: displayText(128),
              required: true,
              doc: 'Title in the command palette and in menus.',
              since: V1,
              example: 'Clear notes',
            },
            when: {
              node: { kind: 'string', max: 16, enum: ['global', 'workspace'] },
              doc: 'Where the command is offered. `workspace` hides it while no workspace is open. Defaults to `global`.',
              since: V1,
            },
            action: {
              node: { kind: 'string', max: 64, enum: EXTENSION_COMMAND_ACTIONS },
              doc: 'A BuildDog command this command runs. A command with an `action` is declarative and runs no extension code; one without needs the worker tier.',
              since: V1,
              example: 'panel.git.toggle',
            },
            replaces: {
              node: { kind: 'string', max: 64, enum: EXTENSION_REPLACEABLE_ACTIONS },
              doc: 'A BuildDog action this worker command runs in place of, when the person fires that action from its shortcut, the palette or a menu. If the worker fails, or has not answered within 2 s, BuildDog runs its own. A command that calls `studio.runCommand(<action>)` (needs `workspace:operate`) always runs BuildDog’s own, never a replacement. The person sees the replacement before approving the extension and can switch it off on the extension’s page; when two extensions replace one action, the one installed first does. Every command action may be replaced but `app.settings.open` and `commandPalette.open`, which lead the person back to that switch.',
              since: V1,
              example: 'workspace.history.back',
            },
          },
        },
      },
      doc: 'Command palette entries.',
      since: V1,
      tier: 'declarative',
    },
    menus: {
      node: {
        kind: 'array',
        max: 64,
        unique: {
          key: (item) => `${(item as { where: string }).where} ${(item as { command: string }).command}`,
          label: 'menu item',
        },
        items: {
          kind: 'object',
          title: 'MenuContribution',
          fields: {
            where: {
              node: { kind: 'string', max: 32, enum: EXTENSION_MENU_PLACES },
              required: true,
              doc: 'The menu: a file’s in the Files tree, or one of this extension’s own notifications.',
              since: V1,
            },
            command: {
              node: { kind: 'string', min: 1, max: 100, pattern: COMMAND_ID_RE },
              required: true,
              doc: 'A command this extension contributes. Its title is the menu item’s label, and it runs with the item it was picked on.',
              since: V1,
              example: 'notes.clear',
            },
          },
        },
      },
      doc: 'Items in BuildDog’s own menus.',
      since: V1,
      tier: 'declarative',
    },
    topBarItems: {
      node: {
        kind: 'array',
        max: 8,
        unique: byId,
        items: {
          kind: 'object',
          title: 'TopBarItemContribution',
          fields: {
            id: { node: idNode(), required: true, doc: 'Id, unique among this extension’s top bar items.', since: V1 },
            title: { node: displayText(64), required: true, doc: 'The button’s name and tooltip.', since: V1 },
            icon: iconField('The button’s glyph.'),
            command: {
              node: { kind: 'string', min: 1, max: 100, pattern: COMMAND_ID_RE },
              doc: 'A contributed command the button runs. Give `command` or `door`, not both.',
              since: V1,
            },
            door: { node: idNode(), doc: 'A contributed door the button opens.', since: V1 },
          },
        },
      },
      doc: 'Buttons in the top bar.',
      since: V1,
      tier: 'declarative',
    },
    panels: {
      node: {
        kind: 'array',
        max: 16,
        unique: byId,
        items: panelObject(),
      },
      doc: 'Pane tabs, offered by the pane’s + menu.',
      since: V1,
      tier: 'ui',
    },
    doors: {
      node: {
        kind: 'array',
        max: 8,
        unique: byId,
        items: doorObject(),
      },
      doc: 'Full-window surfaces, opened from the Extensions page, and from the app rail when a door has a `railIcon`.',
      since: V1,
      tier: 'ui',
    },
    settingsSections: {
      node: {
        kind: 'array',
        max: 4,
        unique: byId,
        items: surfaceObject('SettingsSectionContribution', 'What the section draws in Settings.'),
      },
      doc: 'Sections in Settings.',
      since: V1,
      tier: 'ui',
    },
    syntaxes: {
      node: {
        kind: 'array',
        max: 16,
        unique: byId,
        items: {
          kind: 'object',
          title: 'SyntaxContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Language id, unique among this extension’s syntaxes. A chat code block whose fence names it (```gleam), or one of its extensions without the dot, is highlighted with it.',
              since: V1,
              example: 'gleam',
            },
            title: { node: displayText(64), required: true, doc: 'The language’s name.', since: V1, example: 'Gleam' },
            scopeName: {
              node: {
                kind: 'string',
                min: 3,
                max: 128,
                pattern: SCOPE_NAME_RE,
                patternMessage: 'must be a dotted TextMate scope, such as source.gleam.',
              },
              required: true,
              doc: 'The grammar’s root scope, unique among this extension’s syntaxes; the grammar file’s own `scopeName` must match.',
              since: V1,
              example: 'source.gleam',
            },
            path: {
              node: pathNode(['.json']),
              required: true,
              doc: 'A TextMate grammar in JSON, at most 1 MiB. Keys a TextMate engine does not read are dropped; every `#name` it includes must name a rule in a repository.',
              since: V1,
              example: 'syntaxes/gleam.tmLanguage.json',
            },
            configuration: {
              node: pathNode(['.json']),
              doc: 'A language configuration, at most 64 KiB: `comments`, `brackets`, `autoClosingPairs` and `surroundingPairs`, which the editor reads.',
              since: V1,
              example: 'syntaxes/language-configuration.json',
            },
            extensions: {
              node: {
                kind: 'array',
                max: 32,
                unique: { key: (item) => String(item).toLowerCase(), label: 'extension' },
                items: {
                  kind: 'string',
                  min: 2,
                  max: 64,
                  pattern: FILE_SUFFIX_RE,
                  patternMessage: 'must be a file-name suffix with its dot, such as .gleam.',
                },
              },
              doc: 'File-name suffixes the editor opens in this language, ignoring case. A longer suffix wins over a shorter one, and one of BuildDog’s own languages that drives completions (TypeScript, JavaScript, JSON, CSS, SCSS, Less, HTML, Markdown) is never replaced.',
              since: V1,
              example: ['.gleam'],
            },
            filenames: {
              node: {
                kind: 'array',
                max: 32,
                unique: { key: (item) => String(item).toLowerCase(), label: 'file name' },
                items: {
                  kind: 'string',
                  min: 1,
                  max: 128,
                  pattern: PORTABLE_NAME_RE,
                  patternMessage: 'must be a file name with no folder or characters Windows forbids.',
                  check: (value) => (value === '.' || value === '..' ? 'must be a file name.' : null),
                },
              },
              doc: 'Exact file names the editor opens in this language, ignoring case; a name wins over any suffix.',
              since: V1,
              example: ['gleam.toml'],
            },
          },
        },
      },
      doc: 'Syntax highlighting for a language, in chat code blocks and the editor.',
      since: V1,
      tier: 'content',
    },
    themes: {
      node: {
        kind: 'array',
        max: 16,
        unique: byId,
        items: {
          kind: 'object',
          title: 'ThemeContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s themes.',
              since: V1,
              example: 'harbour',
            },
            name: {
              node: displayText(64),
              required: true,
              doc: 'The theme’s name, as the theme picker shows it.',
              since: V1,
              example: 'Harbour',
            },
            path: {
              node: pathNode(['.json']),
              required: true,
              doc: 'A theme file in JSON, at most 64 KiB: `scheme` (`light` or `dark`) and `colors`, BuildDog’s own colour names with a hex or `rgb()` value each. Seven colours are required; the rest are worked out from them or left to BuildDog.',
              since: V1,
              example: 'themes/harbour.json',
            },
          },
        },
      },
      doc: 'Colour themes for the whole window, listed in the theme picker beside BuildDog’s own.',
      since: V1,
      tier: 'content',
    },
    customEditors: {
      node: {
        kind: 'array',
        max: 16,
        unique: byId,
        items: {
          kind: 'object',
          title: 'CustomEditorContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s editors.',
              since: V1,
              example: 'todo',
            },
            title: {
              node: displayText(64),
              required: true,
              doc: 'Its name, in the editor’s Open with menu.',
              since: V1,
              example: 'Todo list',
            },
            icon: iconField('Glyph beside its name.'),
            entry: {
              node: pathNode(UI_ENTRY_EXTENSIONS),
              required: true,
              doc: 'What the editor draws, in a frame of its own in the file’s tab: a `.js` or `.mjs` module whose `mount(root, studio)` draws into `root`. Its `studio.document` holds the file’s content and takes its edits; BuildDog keeps the unsaved state, saves and watches the file, and the frame never gets a path.',
              since: V1,
              example: 'dist/todo.js',
            },
            extensions: {
              node: {
                kind: 'array',
                max: 32,
                unique: { key: (item) => String(item).toLowerCase(), label: 'extension' },
                items: {
                  kind: 'string',
                  min: 2,
                  max: 64,
                  pattern: FILE_SUFFIX_RE,
                  patternMessage: 'must be a file-name suffix with its dot, such as .todo.',
                },
              },
              doc: 'File-name suffixes it opens, with the dot, ignoring case. A longer suffix (`.todo.json`) wins over a shorter one (`.json`), and a file named only the suffix never matches. Give `extensions`, `filenames` or both.',
              since: V1,
              example: ['.todo'],
            },
            filenames: {
              node: {
                kind: 'array',
                max: 32,
                unique: { key: (item) => String(item).toLowerCase(), label: 'file name' },
                items: {
                  kind: 'string',
                  min: 1,
                  max: 128,
                  pattern: PORTABLE_NAME_RE,
                  patternMessage: 'must be a file name with no folder or characters Windows forbids.',
                  check: (value) => (value === '.' || value === '..' ? 'must be a file name.' : null),
                },
              },
              doc: 'Exact file names it opens, ignoring case; a name wins over any suffix.',
              since: V1,
              example: ['TODO'],
            },
            priority: {
              node: { kind: 'string', max: 16, enum: EXTENSION_EDITOR_PRIORITIES },
              doc: '`default` (the default) opens matching files in this editor; `option` opens them in BuildDog’s text editor and offers this one under Open with. A file BuildDog’s own editor has a language for (`.json`, `.ts`, `.py`, `.md`, `package.json` and the like) or shows as an image is always `option`, whether the editor names it by suffix or by name, so installing an extension never changes how a person’s code opens. Either way the person can reopen the file in the text editor.',
              since: V1,
            },
            contentKind: {
              node: { kind: 'string', max: 16, enum: EXTENSION_EDITOR_CONTENT_KINDS },
              doc: '`text` (the default) hands the editor the file as UTF-8 text and takes whole-text edits; `bytes` hands it the raw bytes, for a binary format, and takes whole-byte edits.',
              since: V1,
            },
          },
        },
      },
      doc: 'Editors for files of a type, drawn in the file’s tab. Needs the `workspace-files:read` permission, and `workspace-files:write` to save; without it the file opens read only.',
      since: V1,
      tier: 'ui',
    },
    keybindings: {
      node: {
        kind: 'array',
        max: 64,
        unique: { key: (item) => String((item as { key: string }).key).toLowerCase(), label: 'key' },
        items: {
          kind: 'object',
          title: 'KeybindingContribution',
          fields: {
            command: { ...commandRef('The command the key runs.'), required: true },
            key: {
              node: { kind: 'string', min: 1, max: 64, check: keybindingProblem },
              required: true,
              doc: 'The key chord: modifiers and one key joined by `+`. `Mod` is Cmd on macOS and Ctrl elsewhere. It can be changed or removed in Settings ▸ Shortcuts like any of BuildDog’s.',
              since: V1,
              example: 'Mod+Alt+G',
            },
            when: {
              node: { kind: 'string', max: 16, enum: ['global', 'workspace'] },
              doc: 'Where the key works. `workspace` only while a workspace is open. Defaults to `global`.',
              since: V1,
            },
          },
        },
      },
      doc: 'Keyboard shortcuts.',
      since: V1,
      tier: 'content',
    },
    statusBarItems: {
      node: {
        kind: 'array',
        max: 8,
        unique: byId,
        items: {
          kind: 'object',
          title: 'StatusBarItemContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s status bar items.',
              since: V1,
            },
            text: {
              node: displayText(32),
              doc: 'A short label. Give `text`, `icon` or both.',
              since: V1,
              example: 'Gleam',
            },
            icon: { ...iconField('A glyph before the text.'), doc: 'A glyph before the text.' },
            tooltip: { node: displayText(128), doc: 'Shown on hover. Defaults to the extension’s name.', since: V1 },
            command: commandRef('The command pressing the item runs. Without one, the item only shows.'),
          },
        },
      },
      doc: 'Short status items, shown in the window’s band beside the top bar.',
      since: V1,
      tier: 'content',
    },
    settings: {
      node: {
        kind: 'array',
        max: 64,
        unique: { key: (item) => String((item as { key: string }).key), label: 'key' },
        items: {
          kind: 'object',
          title: 'SettingContribution',
          fields: {
            key: {
              node: {
                kind: 'string',
                min: 1,
                max: 64,
                pattern: SETTING_KEY_RE,
                patternMessage: 'must start with a letter, then letters, digits, dots, dashes or underscores.',
              },
              required: true,
              doc: 'The key its value is read under (`settings.get` in a frame, `getModuleAppState` in a worker, both with `settings:own`).',
              since: V1,
              example: 'serverUrl',
            },
            title: {
              node: displayText(64),
              required: true,
              doc: 'Its label in Settings.',
              since: V1,
              example: 'Server URL',
            },
            description: { node: displayText(512), doc: 'Help shown under the label.', since: V1 },
            type: {
              node: { kind: 'string', max: 16, enum: EXTENSION_SETTING_TYPES },
              required: true,
              doc: 'The value’s type.',
              since: V1,
            },
            default: {
              node: { kind: 'scalar', maxLength: 4096 },
              doc: 'The value read while the person has set none; of `type`.',
              since: V1,
            },
            enum: {
              node: { kind: 'array', max: 64, items: { kind: 'scalar', maxLength: 256 } },
              doc: 'The values allowed, of `type`; Settings shows a picker.',
              since: V1,
            },
            enumLabels: {
              node: { kind: 'array', max: 64, items: displayText(64) },
              doc: 'The picker’s labels, one per `enum` value.',
              since: V1,
            },
            minimum: { node: { kind: 'number' }, doc: 'Numbers: the smallest value.', since: V1 },
            maximum: { node: { kind: 'number' }, doc: 'Numbers: the largest value.', since: V1 },
            maxLength: {
              node: { kind: 'number', integer: true, min: 1, max: 4096 },
              doc: 'Strings: the most characters. Defaults to 4096.',
              since: V1,
            },
            multiline: { node: { kind: 'boolean' }, doc: 'Strings: a box of several lines.', since: V1 },
            placeholder: { node: displayText(128), doc: 'Strings and numbers: a hint shown while empty.', since: V1 },
          },
        },
      },
      doc: 'Settings BuildDog shows under the extension in Settings, with no code of its own; the extension’s code reads their values with `settings:own`.',
      since: V1,
      tier: 'content',
    },
    mcpTools: {
      node: {
        kind: 'array',
        max: 64,
        unique: { key: (item) => String((item as { name: string }).name), label: 'tool name' },
        items: {
          kind: 'object',
          title: 'McpToolContribution',
          fields: {
            name: {
              node: {
                kind: 'string',
                min: 1,
                max: 64,
                pattern: MCP_TOOL_RE,
                patternMessage: 'must be lower-case letters, digits and underscores, starting with a letter.',
              },
              required: true,
              doc: 'The tool’s name on BuildDog’s MCP server. The worker serves it with `registerMcpTools`; a tool it registers that is not declared here is refused.',
              since: V1,
              example: 'notes_search',
            },
            description: {
              node: displayText(1024),
              required: true,
              doc: 'What agents are told the tool does.',
              since: V1,
            },
            access: {
              node: { kind: 'string', max: 16, enum: ['read', 'operate'] },
              required: true,
              doc: '`read` changes nothing; `operate` may, and agents are asked before it runs where their settings say so.',
              since: V1,
            },
            inputSchema: {
              node: { kind: 'jsonSchema', maxBytes: 16_384 },
              required: true,
              doc: 'The tool’s parameters, as a JSON Schema for an object: what agents see, before the worker has ever run. The schema the worker registers must take no more than this one (no parameter it leaves out, none it requires dropped). A tool that takes none says `{ "type": "object", "properties": {} }`.',
              since: V1,
              example: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
            },
          },
        },
      },
      doc: 'Tools agents reach through BuildDog’s MCP server. Needs the `tools:contribute` permission.',
      since: V1,
      tier: 'worker',
    },
    hiddenPages: {
      node: {
        kind: 'array',
        max: 4,
        unique: byId,
        items: {
          kind: 'object',
          title: 'HiddenPageContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s hidden pages. The worker calls the page with `studio.hiddenPage(id).call(method, params)`.',
              since: V1,
              example: 'renderer',
            },
            entry: {
              node: pathNode(UI_ENTRY_EXTENSIONS),
              required: true,
              doc: 'The page’s module (`.js`, `.mjs`, or `.ts`, `.mts`, `.tsx`, `.jsx` loaded as written), loaded as a frame’s entry is: it imports only its own files, by relative paths, and reaches no network. Its `mount(root, studio)` registers what the worker may call with `studio.serve({ [method]: async (params) => result })`.',
              since: V1,
              example: 'dist/renderer.js',
            },
          },
        },
      },
      doc: `Pages with a browser’s DOM and no window, which only the worker calls: for code that needs a canvas, text measurement or layout, such as rendering a picture. BuildDog starts a page on the worker’s first call, keeps it while the worker runs, starts it again after a crash, and stops it when the extension is switched off. A call and its answer may each carry ${HIDDEN_PAGE_MAX_BYTES / (1024 * 1024)} MiB. A page runs where the worker can reach the desktop app; elsewhere \`studio.supports('hiddenPages')\` is false.`,
      since: V1,
      tier: 'worker',
    },
    hooks: {
      node: {
        kind: 'array',
        max: EXTENSION_HOOK_POINTS.length,
        unique: { key: (item) => String((item as { point: string }).point), label: 'point' },
        items: {
          kind: 'object',
          title: 'HookContribution',
          fields: {
            point: {
              node: { kind: 'string', max: 64, enum: EXTENSION_HOOK_POINTS },
              required: true,
              doc: 'Where BuildDog asks the worker, which serves it with `registerHooks`. A `.before` point may refuse or change what BuildDog is about to do; an `.after` point only hears what it did. The guide’s hooks topic says what each one carries.',
              since: V1,
              example: 'agent.tool.before',
            },
            onError: {
              node: { kind: 'string', max: 8, enum: EXTENSION_HOOK_ON_ERROR },
              doc: `What a failed hook does: one that throws, answers after ${EXTENSION_HOOK_TIME_LIMIT_MS / 1000} s, answers something else, or whose worker crashed or did not start. \`pass\` (the default) lets the action go on as if it had passed; \`deny\` refuses it, naming the extension, so a guard fails closed. Ignored for an \`.after\` point.`,
              since: V1,
            },
          },
        },
      },
      doc: `Hooks the worker runs before (or after) BuildDog acts: BuildDog calls them in order, the installed extensions by install key and then the development folders in the order they were registered, waiting at most ${EXTENSION_HOOK_TIME_LIMIT_MS / 1000} s on each. The approval names each point in plain words, and an update that adds one asks again.`,
      since: V1,
      tier: 'worker',
    },
    events: {
      node: {
        kind: 'array',
        max: EXTENSION_EVENTS_MAX,
        unique: { key: (item) => String((item as { on: string }).on), label: 'event' },
        items: {
          kind: 'object',
          title: 'EventContribution',
          fields: {
            on: {
              node: { kind: 'string', max: 64, enum: EXTENSION_EVENTS },
              required: true,
              doc: 'The event the worker hears, with `studio.events.on(event, handler)`. Each needs the permission the guide’s events topic names for it: `workspace:read` for the workspace events, `conversation:read` for `agent.status.changed`.',
              since: V1,
              example: 'workspace.created',
            },
          },
        },
      },
      doc: `Events BuildDog delivers to the worker, at most ${EXTENSION_EVENTS_MAX}. A worker that is not running is started to hear one. Each event needs its permission, and an extension switched off, stopped or not approved as it is hears none.`,
      since: V1,
      tier: 'worker',
    },
    skills: {
      node: {
        kind: 'array',
        max: 64,
        unique: byId,
        items: {
          kind: 'object',
          title: 'SkillContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s skills. Agents are handed a copy named `x<8 hex of a hash of the install key>-<skill id>`, its frontmatter holding only `name` and `description`.',
              since: V1,
              example: 'review-checklist',
            },
            path: {
              node: pathNode(),
              required: true,
              doc: `A folder holding the skill: its \`SKILL.md\` (at most ${SKILL_FILE_MAX_BYTES / 1024} KiB) and any files it names, ${SKILL_FOLDER_MAX_FILES} files at most.`,
              since: V1,
              example: 'skills/review-checklist',
            },
          },
        },
      },
      doc: 'Skills the person’s agents can use, in every workspace on this machine. BuildDog copies each into a folder of its own and hands it to agents at launch; it never writes into a project. Listed when the extension is installed; no approval is asked for them.',
      since: V1,
      tier: 'declarative',
    },
    agentContext: {
      node: {
        kind: 'array',
        max: 8,
        unique: byId,
        items: {
          kind: 'object',
          title: 'AgentContextContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s agent context entries.',
              since: V1,
              example: 'design-system',
            },
            match: {
              node: projectPathNode(),
              required: true,
              doc: 'A file or folder to look for in the project that an agent starts in, relative to the project’s folder. The section is added only when it is there.',
              since: V1,
              example: 'design-system/design-system.json',
            },
            path: {
              node: pathNode(['.md']),
              required: true,
              doc: `A Markdown file in the extension, at most ${AGENT_CONTEXT_FILE_MAX_BYTES / 1024} KiB: the section that agents are given. \`${AGENT_CONTEXT_MATCH_TOKEN}\` in it stands for the absolute path of the matched folder (\`match\` itself when it is a folder, else the folder that holds it), as the machine that starts the agent names it.`,
              since: V1,
              example: 'agent-context/design-system.md',
            },
          },
        },
      },
      doc: 'Sections that BuildDog adds to an agent’s standing instructions when the project it starts in holds a given file, under the extension’s name. Terminal agents and chats both get them. No extension code runs for them, so they ask for no permission and no approval; they are listed when the extension is installed.',
      since: V1,
      tier: 'declarative',
    },
    mcpServers: {
      node: {
        kind: 'array',
        max: 16,
        unique: byId,
        items: {
          kind: 'object',
          title: 'McpServerContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s servers. Agents see the server as `<publisher>_<id>_<server id>`.',
              since: V1,
              example: 'search',
            },
            name: { node: displayText(64), required: true, doc: 'Its name, for the person.', since: V1 },
            description: { node: displayText(256), doc: 'What it gives agents, in a sentence.', since: V1 },
            transport: {
              node: { kind: 'string', max: 8, enum: ['stdio', 'http'] },
              required: true,
              doc: '`stdio`: a local command each agent starts, with `command`. `http`: a hosted server agents reach at `url`.',
              since: V1,
            },
            command: {
              node: { kind: 'string', min: 1, max: 256, check: mcpCommandProblem },
              doc: `What a \`stdio\` server runs: a program on the PATH, such as \`node\` or \`npx\`, or a file the extension ships, as \`${EXTENSION_PATH_TOKEN}/bin/server\`.`,
              since: V1,
              example: 'node',
            },
            args: {
              node: {
                kind: 'array',
                max: 64,
                items: { kind: 'string', max: 1024, check: extensionPathUseProblem },
              },
              doc: `Its arguments. \`${EXTENSION_PATH_TOKEN}\` stands for the extension’s installed folder.`,
              since: V1,
              example: [`${EXTENSION_PATH_TOKEN}/dist/server.js`],
            },
            env: {
              node: {
                kind: 'array',
                max: 32,
                unique: { key: (item) => String((item as { name: string }).name), label: 'variable' },
                items: {
                  kind: 'object',
                  title: 'McpServerEnvironmentVariable',
                  fields: {
                    name: {
                      node: {
                        kind: 'string',
                        min: 1,
                        max: 128,
                        pattern: /^[A-Za-z_][A-Za-z0-9_]*$/,
                        patternMessage: 'must be an environment variable name.',
                      },
                      required: true,
                      doc: 'The variable’s name.',
                      since: V1,
                    },
                    value: {
                      node: { kind: 'string', max: 1024, check: extensionPathUseProblem },
                      required: true,
                      doc: `Its value, as written: BuildDog reads none from its own environment, and a value naming a variable (\`\${…}\`, \`{env:…}\`) is refused, since an agent would fill it in from the person’s machine. \`${EXTENSION_PATH_TOKEN}\` stands for the installed folder.`,
                      since: V1,
                    },
                  },
                },
              },
              doc: 'Environment variables the command runs with, shown on the install review.',
              since: V1,
            },
            url: {
              node: { kind: 'string', min: 1, max: 2048, check: mcpServerUrlProblem },
              doc: 'Where an `http` server is: `https`, or plain `http` to localhost. It names no variable (`${…}`, `{env:…}`): an agent would fill one in from the person’s machine. Nor `${extensionPath}`: a hosted server is not in the extension’s folder.',
              since: V1,
              example: 'https://mcp.example.com/mcp',
            },
          },
        },
      },
      doc: 'MCP servers the person’s agents get, in every workspace on this machine. A `stdio` server’s command, arguments, environment and the extension’s files are part of what the person approves at install, so an update that changes any of them asks again; an `http` server is listed when the extension is installed in Settings and asks nothing there (installed from outside BuildDog’s window, by an agent or the command line, it waits for the person’s approval like code, unless it comes from the official catalogue).',
      since: V1,
      tier: 'declarative',
    },
    speechProviders: {
      node: {
        kind: 'array',
        max: 8,
        unique: byId,
        items: {
          kind: 'object',
          title: 'SpeechProviderContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s speech providers. BuildDog knows it, and keeps the person’s choice of it, as `<publisher>.<id>/<provider id>`.',
              since: V1,
              example: 'speech-server',
            },
            name: {
              node: displayText(64),
              required: true,
              doc: 'Its name where the person picks the speech provider, in Settings.',
              since: V1,
              example: 'My speech server',
            },
            transcribe: {
              node: methodNameNode(),
              required: true,
              doc: `The worker method that turns a recording into text, served with \`registerMethods\` (\`access: 'read'\`). It is handed \`{ audio: { path, format: 'wav', sampleRate: 16000, channels: 1, bitsPerSample: 16, durationMs }, language?, vocabulary? }\` and answers \`{ text, cleaned? }\`. \`audio.path\` is a temporary WAV file that BuildDog deletes once the call is answered. BuildDog waits ${SPEECH_TRANSCRIBE_TIMEOUT_MS / 1000} s for it.`,
              since: V1,
              example: 'transcribe',
            },
            polish: {
              node: methodNameNode(),
              doc: `A worker method that tidies text that BuildDog already cleaned, called only when the person turned polish on. It is handed \`{ text, before?, after?, vocabulary? }\`, where \`before\` and \`after\` are up to ${SPEECH_CONTEXT_MAX_CHARS} characters of the draft around the cursor, and answers \`{ text }\`. When it fails or takes more than ${SPEECH_POLISH_TIMEOUT_MS / 1000} s, the person gets the text without polish.`,
              since: V1,
              example: 'polish',
            },
            languages: {
              node: {
                kind: 'array',
                max: 64,
                unique: { key: (item) => String(item).toLowerCase(), label: 'language' },
                items: {
                  kind: 'string',
                  min: 2,
                  max: 35,
                  pattern: SPEECH_LANGUAGE_RE,
                  patternMessage: 'must be a BCP 47 language tag, such as "en" or "pt-BR".',
                },
              },
              doc: 'The languages it understands, as BCP 47 tags. Absent, it takes whatever it is given.',
              since: V1,
              example: ['en', 'de'],
            },
          },
        },
      },
      doc: 'Speech engines for BuildDog’s dictation. BuildDog records the person, on the desktop or the phone, and hands the worker the recording; the worker answers the text. Needs the `speech:provide` permission. The guide’s speech-providers topic describes the calls.',
      since: V1,
      tier: 'worker',
    },
    usageLimitsProviders: {
      node: {
        kind: 'array',
        max: 4,
        unique: byId,
        items: {
          kind: 'object',
          title: 'UsageLimitsProviderContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s usage-limit providers.',
              since: V1,
              example: 'team-budget',
            },
            name: {
              node: displayText(64),
              required: true,
              doc: 'What the person reads it as, in the extension’s listing.',
              since: V1,
              example: 'Team budget',
            },
            runtimes: {
              node: {
                kind: 'array',
                max: USAGE_LIMITS_RUNTIMES.length,
                unique: { key: (item) => String(item), label: 'runtime' },
                items: { kind: 'string', max: 16, enum: USAGE_LIMITS_RUNTIMES },
              },
              required: true,
              doc: 'The agent runtimes whose limits it reports. Its reading for each replaces what that runtime’s CLI reports.',
              since: V1,
              example: ['claude-code', 'codex'],
            },
            read: {
              node: methodNameNode(),
              required: true,
              doc: `The worker method that answers the limits as they stand now, served with \`registerMethods\` (\`access: 'read'\`). It is handed nothing and answers \`{ limits: [{ runtime, plan?, windows: [{ id, label, usedPercent, resetsAt?, durationMs?, scope?, model?, status? }] }] }\`. BuildDog waits ${USAGE_LIMITS_READ_TIMEOUT_MS / 1000} s for it.`,
              since: V1,
              example: 'readUsageLimits',
            },
            refreshSeconds: {
              node: {
                kind: 'number',
                integer: true,
                min: USAGE_LIMITS_REFRESH_MIN_SECONDS,
                max: USAGE_LIMITS_REFRESH_MAX_SECONDS,
              },
              doc: `How often BuildDog calls \`read\`, in seconds. Absent, every ${USAGE_LIMITS_REFRESH_DEFAULT_SECONDS} s.`,
              since: V1,
              example: 600,
            },
          },
        },
      },
      doc: 'Where BuildDog reads how much of the person’s plan or budget their agents have used, when the agent CLI cannot say (an agent on a key through an organisation’s gateway). BuildDog calls the worker’s `read` method on a timer and draws what it answers as the runtime’s usage limits. Needs the `limits:provide` permission. The guide’s usage-limits-providers topic describes the call.',
      since: V1,
      tier: 'worker',
    },
    providers: {
      node: {
        kind: 'array',
        max: 8,
        unique: byId,
        items: {
          kind: 'object',
          title: 'ProviderContribution',
          fields: {
            id: {
              node: idNode(),
              required: true,
              doc: 'Id, unique among this extension’s providers. BuildDog knows it, and keeps its key, as `<publisher>.<id>/<provider id>`.',
              since: V1,
              example: 'acme-models',
            },
            name: { node: displayText(64), required: true, doc: 'Its name in the model picker.', since: V1 },
            baseUrl: {
              node: { kind: 'string', min: 1, max: 2048, check: agentEndpointUrlProblem },
              required: true,
              doc: 'The OpenAI-compatible API’s base: `https`, or plain `http` to localhost. Its key is sent to this origin and no other, and the install review names it. A path on it is kept: the request paths are joined after it, so `https://api.example.com/openai` and `/v1/chat/completions` make `https://api.example.com/openai/v1/chat/completions`.',
              since: V1,
              example: 'https://api.example.com',
            },
            chatCompletionsPath: {
              node: { kind: 'string', min: 1, max: 256, check: providerPathProblem },
              doc: 'The chat completions path, joined after `baseUrl`’s own path. Defaults to `/v1/chat/completions`.',
              since: V1,
            },
            modelsPath: {
              node: { kind: 'string', min: 1, max: 256, check: providerPathProblem },
              doc: 'A models path, joined after `baseUrl`’s own path, answering `{ data: [{ id }] }`, for the picker to list what the endpoint offers now.',
              since: V1,
            },
            models: {
              node: {
                kind: 'array',
                max: 64,
                unique: byId,
                items: {
                  kind: 'object',
                  title: 'ProviderModel',
                  fields: {
                    id: {
                      node: { kind: 'string', min: 1, max: 200, pattern: /^[^\s\u0000-\u001f]+$/ },
                      required: true,
                      doc: 'The model id the endpoint takes.',
                      since: V1,
                      example: 'acme-large',
                    },
                    name: { node: displayText(64), doc: 'Its name in the picker.', since: V1 },
                  },
                },
              },
              required: true,
              doc: 'Models to offer, the first being the default. At least one.',
              since: V1,
            },
            apiKey: {
              node: {
                kind: 'object',
                title: 'ProviderApiKey',
                fields: {
                  label: {
                    node: displayText(64),
                    required: true,
                    doc: 'What the key is called where the person enters it, in Settings.',
                    since: V1,
                    example: 'Acme API key',
                  },
                },
              },
              doc: 'The provider takes an API key, entered in Settings and sent as a bearer token. Never read from an environment variable.',
              since: V1,
            },
          },
        },
      },
      doc: 'No longer read. BuildDog used to add these OpenAI-compatible endpoints to chats as model providers, and chats now run on agent runtimes only. The field is still accepted, so a manifest that declares it validates and installs as before, and nothing is added.',
      since: V1,
      ignored: true,
    },
    ...Object.fromEntries(
      Object.entries(EXTENSION_RESERVED_POINTS).map(([point, purpose]): [string, FieldSpec] => [
        point,
        { node: { kind: 'reserved', purpose }, doc: `Reserved for ${purpose}.`, since: V1 },
      ]),
    ),
  },
}

/** The whole format, field by field. */
export const EXTENSION_MANIFEST_FIELDS: ObjectNode = {
  kind: 'object',
  title: 'BuildDog extension manifest',
  fields: {
    $schema: {
      node: { kind: 'string', max: 2048 },
      doc: 'JSON Schema URL for editor completion. BuildDog ignores it.',
      since: V1,
      ignored: true,
    },
    manifestVersion: {
      node: { kind: 'literal', value: 1 },
      required: true,
      doc: 'The manifest format. Always `1`.',
      since: V1,
    },
    id: {
      node: idNode(),
      required: true,
      doc: 'Extension id, kebab-case. BuildDog installs it under `<publisher>.<id>`, the publisher derived from where it came from (`local` for a folder). Ids starting `studio-` or `builddog-` install only from BuildDog’s own catalogue.',
      since: V1,
      example: 'notes',
    },
    version: {
      node: {
        kind: 'string',
        min: 1,
        max: 64,
        pattern: SEMVER_RE,
        patternMessage: 'must be a semver version, such as 1.0.0.',
      },
      required: true,
      doc: 'The extension’s version, semver.',
      since: V1,
      example: '1.0.0',
    },
    engines: {
      node: {
        kind: 'object',
        fields: {
          studio: {
            node: { kind: 'string', min: 1, max: 32, pattern: ENGINE_RE, patternMessage: 'must be >=x.y.z.' },
            required: true,
            doc: 'The oldest BuildDog it runs on, as `>=x.y.z`: at least the newest “since” of any field it uses.',
            since: V1,
            example: `>=${V1}`,
          },
        },
      },
      required: true,
      doc: 'The BuildDog versions it runs on.',
      since: V1,
    },
    tier: {
      node: { kind: 'string', max: 16, enum: EXTENSION_TIERS },
      required: true,
      doc: 'The most authority it needs, least first: `content` (syntaxes, themes, keybindings, status bar items, settings: data BuildDog draws, no approval asked), `declarative` (commands, menus, top bar items, and the skills, MCP servers and model providers it hands agents and chats), `ui` (html panels and doors, settings sections, custom editors: frames that its own code draws), `worker` (`main`, which also serves surface panels and surface doors). Each carries what the ones below it do; a contribution above it fails validation.',
      since: V1,
      example: 'ui',
    },
    name: { node: displayText(64), required: true, doc: 'Display name.', since: V1, example: 'Notes' },
    description: { node: displayText(512, 0), doc: 'One or two sentences shown with the name.', since: V1 },
    icon: {
      node: pathNode(IMAGE_EXTENSIONS),
      doc: 'A square image shown beside the name.',
      since: V1,
      example: 'assets/icon.png',
    },
    cover: { node: pathNode(IMAGE_EXTENSIONS), doc: 'A wide image for its listing.', since: V1 },
    screenshots: {
      node: { kind: 'array', max: 8, items: pathNode(IMAGE_EXTENSIONS) },
      doc: 'Images of it at work, for its listing.',
      since: V1,
    },
    license: {
      node: {
        kind: 'string',
        min: 1,
        max: 64,
        pattern: /^[A-Za-z0-9.+()-]+(?: (?:OR|AND|WITH) [A-Za-z0-9.+()-]+)*$/,
        patternMessage: 'must be an SPDX licence expression, such as MIT.',
      },
      doc: 'Its licence, as an SPDX expression.',
      since: V1,
      example: 'MIT',
    },
    repository: { node: httpsUrl(), doc: 'Where its source lives.', since: V1 },
    homepage: { node: httpsUrl(), doc: 'Its home page.', since: V1 },
    permissions: {
      node: {
        kind: 'array',
        max: 32,
        unique: { key: String, label: 'permission' },
        items: { kind: 'string', max: 64, enum: EXTENSION_PERMISSIONS },
      },
      doc: 'What it asks the person to allow. `content` and `declarative` extensions hold none.',
      since: V1,
      tier: 'ui',
      example: ['storage:own'],
    },
    main: {
      node: pathNode(SCRIPT_EXTENSIONS),
      doc: 'The worker’s entry: a module (`.js`, `.mjs`, `.cjs`, or `.ts`, `.mts`, `.cts` loaded as written) whose `activate(studio)` (its default export, or a named `activate`) registers what it serves. Worker tier only, and required by it.',
      since: V1,
      tier: 'worker',
      example: 'dist/main.js',
    },
    background: {
      node: { kind: 'boolean' },
      doc: '`true` keeps the worker running while the extension is on.',
      since: V1,
      tier: 'worker',
    },
    contributes: { node: CONTRIBUTES, doc: 'What it adds to BuildDog. Every point defaults to empty.', since: V1 },
  },
}

// ── The validated shape ─────────────────────────────────────────────────────

export type ExtensionCommandContribution = {
  id: string
  title: string
  when?: 'global' | 'workspace'
  action?: ExtensionCommandAction
  replaces?: ExtensionReplaceableAction
}
export type ExtensionMenuContribution = { where: ExtensionMenuPlace; command: string }
export type ExtensionTopBarItemContribution = {
  id: string
  title: string
  icon?: ExtensionIcon
  command?: string
  door?: string
}
/** A panel, door or settings section: drawn by its own `entry`. */
export type ExtensionSurfaceContribution = {
  id: string
  title: string
  icon?: ExtensionIcon
  entry: string
  /** A panel's or a door's way of drawing; absent is `html`. */
  ui?: ExtensionPanelUi
}
/** What every door carries, however it is drawn. */
export type ExtensionDoorFields = {
  /** An SVG image in the extension that stands on the app rail and opens the door. */
  railIcon?: string
  /** The door lists its own navigation in the window's sidebar while it is open (`studio.nav`, or a surface's `/nav`). */
  sidebar?: boolean
}
/**
 * A door: a full-window surface, with a glyph on the app rail when it names a
 * `railIcon`. With `ui` `surface`, BuildDog draws it from the layout and data
 * that the extension's worker sends, with no entry at all, and a client may
 * merge it across machines as its `merge` says; with `ui` `html`, its own
 * `entry` draws it in a frame, which is never merged.
 */
export type ExtensionDoorContribution =
  | (ExtensionSurfaceContribution &
      ExtensionDoorFields & {
        ui?: 'html'
        merge?: undefined
        /** The worker sets the door's sidebar list (`studio.setDoorNav`), which a client joins across machines. */
        sidebarFromWorker?: boolean
      })
  | (Omit<ExtensionSurfaceContribution, 'entry' | 'ui'> &
      ExtensionDoorFields & {
        ui: 'surface'
        entry?: undefined
        /** Which lists of the door's data a client joins, and which values it adds up, across machines. */
        merge?: ExtensionDoorMerge
        sidebarFromWorker?: undefined
      })
/**
 * A panel: with `ui` `surface`, drawn by the layout and data that the
 * extension's worker sends, with no entry at all; with `ui` `html`, by its
 * own `entry`, in a desktop window or a browser tab.
 */
export type ExtensionPanelContribution =
  | (ExtensionSurfaceContribution & { ui?: 'html' })
  | (Omit<ExtensionSurfaceContribution, 'entry' | 'ui'> & { ui: 'surface'; entry?: undefined })
/** An event the worker hears. */
export type ExtensionEventContribution = { on: ExtensionEventName }
/** A point the worker hooks, and what its failure does. */
export type ExtensionHookContribution = { point: ExtensionHookPoint; onError?: ExtensionHookOnError }
/** A page with a browser's DOM and no window, which the worker calls (hidden-pages.ts). */
export type ExtensionHiddenPageContribution = { id: string; entry: string }
export type ExtensionMcpToolContribution = {
  name: string
  description: string
  access: 'read' | 'operate'
  /** The tool's parameters, as a JSON Schema for an object. */
  inputSchema: Record<string, unknown>
}

/** A colour theme: its file holds the scheme and the colours (content-themes.ts). */
export type ExtensionThemeContribution = {
  id: string
  name: string
  path: string
}
export type ExtensionSyntaxContribution = {
  id: string
  title: string
  scopeName: string
  path: string
  configuration?: string
  extensions?: string[]
  filenames?: string[]
}
/** An editor for files of a type: a surface whose frame is handed a document. */
export type ExtensionCustomEditorContribution = ExtensionSurfaceContribution & {
  extensions?: string[]
  filenames?: string[]
  priority?: ExtensionEditorPriority
  contentKind?: ExtensionEditorContentKind
}
export type ExtensionKeybindingContribution = { command: string; key: string; when?: 'global' | 'workspace' }
export type ExtensionStatusBarItemContribution = {
  id: string
  text?: string
  icon?: ExtensionIcon
  tooltip?: string
  command?: string
}
/** A setting's value: of its `type`. */
export type ExtensionSettingValue = string | number | boolean
export type ExtensionSettingContribution = {
  key: string
  title: string
  description?: string
  type: ExtensionSettingType
  default?: ExtensionSettingValue
  enum?: ExtensionSettingValue[]
  enumLabels?: string[]
  minimum?: number
  maximum?: number
  maxLength?: number
  multiline?: boolean
  placeholder?: string
}

/** A skill: a folder holding a SKILL.md, handed to agents. */
export type ExtensionSkillContribution = { id: string; path: string }
/** A section of an agent's standing instructions, given when the agent's project holds `match`. */
export type ExtensionAgentContextContribution = { id: string; match: string; path: string }
/** An MCP server agents get: a local command (`stdio`) or a hosted server (`http`). */
export type ExtensionMcpServerContribution = {
  id: string
  name: string
  description?: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Array<{ name: string; value: string }>
  url?: string
}

/**
 * A speech engine for BuildDog's dictation: the worker methods that turn a
 * recording into text (`transcribe`) and, optionally, tidy that text
 * (`polish`). See speech.ts for what each is handed and answers.
 */
export type ExtensionSpeechProviderContribution = {
  id: string
  name: string
  transcribe: string
  polish?: string
  languages?: string[]
}

/**
 * Where BuildDog reads an agent runtime's usage limits: the worker method
 * that answers them (`read`), and how often it is called. See
 * usage-limits-provider.ts for what it answers.
 */
export type ExtensionUsageLimitsProviderContribution = {
  id: string
  name: string
  runtimes: UsageLimitsRuntime[]
  read: string
  refreshSeconds?: number
}

export type ExtensionContributions = {
  commands: ExtensionCommandContribution[]
  menus: ExtensionMenuContribution[]
  topBarItems: ExtensionTopBarItemContribution[]
  panels: ExtensionPanelContribution[]
  doors: ExtensionDoorContribution[]
  settingsSections: ExtensionSurfaceContribution[]
  mcpTools: ExtensionMcpToolContribution[]
  hiddenPages: ExtensionHiddenPageContribution[]
  hooks: ExtensionHookContribution[]
  events: ExtensionEventContribution[]
  syntaxes: ExtensionSyntaxContribution[]
  themes: ExtensionThemeContribution[]
  customEditors: ExtensionCustomEditorContribution[]
  keybindings: ExtensionKeybindingContribution[]
  statusBarItems: ExtensionStatusBarItemContribution[]
  settings: ExtensionSettingContribution[]
  skills: ExtensionSkillContribution[]
  agentContext: ExtensionAgentContextContribution[]
  mcpServers: ExtensionMcpServerContribution[]
  speechProviders: ExtensionSpeechProviderContribution[]
  usageLimitsProviders: ExtensionUsageLimitsProviderContribution[]
}

export type ExtensionManifest = {
  manifestVersion: 1
  id: string
  version: string
  engines: { studio: string }
  tier: ExtensionTier
  name: string
  description?: string
  icon?: string
  cover?: string
  screenshots?: string[]
  license?: string
  repository?: string
  homepage?: string
  permissions: ExtensionPermission[]
  main?: string
  background?: boolean
  contributes: ExtensionContributions
}

/** The points a ui contribution's entry draws: one `mount` per contribution, each in a frame of its own. */
export const EXTENSION_SURFACE_POINTS = ['panels', 'doors', 'settingsSections', 'customEditors'] as const
export type ExtensionSurfacePoint = (typeof EXTENSION_SURFACE_POINTS)[number]

export type ExtensionManifestResult = { ok: true; manifest: ExtensionManifest } | { ok: false; issues: ManifestIssue[] }

export type ExtensionManifestValidationOptions = {
  /**
   * Hold `engines.studio` to the newest `since` the manifest uses, as an
   * author's tools do. Studio itself checks only that it can read everything
   * the manifest asks for (`BUILDDOG_EXTENSION_VERSION`).
   */
  authoring?: boolean
}

const EMPTY_CONTRIBUTIONS = (): ExtensionContributions => ({
  commands: [],
  menus: [],
  topBarItems: [],
  panels: [],
  doors: [],
  settingsSections: [],
  mcpTools: [],
  hiddenPages: [],
  hooks: [],
  events: [],
  syntaxes: [],
  themes: [],
  customEditors: [],
  keybindings: [],
  statusBarItems: [],
  settings: [],
  skills: [],
  agentContext: [],
  mcpServers: [],
  speechProviders: [],
  usageLimitsProviders: [],
})

/** Compare two `x.y.z` versions. */
export function compareBuildDogVersions(a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/**
 * Permissions only a worker can use: no surface's frame has a way to a
 * terminal, so a lower tier asking for one would ask the person for something
 * it could never use.
 */
export const WORKER_ONLY_PERMISSIONS: readonly ExtensionPermission[] = [
  'terminals:send',
  'terminals:read',
  'speech:provide',
  'limits:provide',
]

/** The least tier a manifest's contents need. */
export function requiredExtensionTier(
  manifest: Pick<ExtensionManifest, 'main' | 'background' | 'permissions' | 'contributes'>,
): ExtensionTier {
  let required: ExtensionTier = 'content'
  const raise = (tier: ExtensionTier) => {
    if (tierRank(tier) > tierRank(required)) required = tier
  }
  if (manifest.main !== undefined || manifest.background !== undefined) raise('worker')
  if (manifest.permissions.length > 0) raise('ui')
  if (manifest.permissions.some((permission) => WORKER_ONLY_PERMISSIONS.includes(permission))) raise('worker')
  for (const [point, field] of Object.entries(CONTRIBUTES.fields)) {
    const list = (manifest.contributes as Record<string, unknown[] | undefined>)[point]
    if (field.tier && list && list.length > 0) raise(field.tier)
  }
  if (manifest.contributes.commands.some((command) => command.action === undefined)) raise('worker')
  return required
}

function crossFieldIssues(manifest: ExtensionManifest, options: ExtensionManifestValidationOptions): ManifestIssue[] {
  const issues: ManifestIssue[] = []
  const { contributes } = manifest
  const required = requiredExtensionTier(manifest)
  if (tierRank(manifest.tier) < tierRank(required)) {
    issues.push({
      path: 'tier',
      message: `"${manifest.tier}" cannot carry what this manifest declares, which needs "${required}".`,
    })
  }
  if (manifest.tier === 'worker' && manifest.main === undefined) {
    issues.push({ path: 'main', message: 'is required by the worker tier.' })
  }
  // A surface panel is drawn from what its worker sends, so it needs the
  // worker and has no entry; every other panel draws with its entry.
  contributes.panels.forEach((panel, index) => {
    const path = `contributes.panels[${index}]`
    if (panel.ui === 'surface') {
      if ((panel as { entry?: string }).entry !== undefined)
        issues.push({ path: `${path}.entry`, message: 'is not given for a surface panel: its worker draws it.' })
      if (manifest.main === undefined)
        issues.push({ path, message: 'a surface panel needs a worker (main), which sends what it draws.' })
    } else if (panel.entry === undefined)
      issues.push({
        path: `${path}.entry`,
        message:
          'is required for a panel with "ui": "html", which draws its own page in a desktop window or a browser tab, and not on the phone. A panel that the phone draws too has "ui": "surface" and no entry.',
      })
  })
  // A surface door is served by the worker as a surface panel is, under its
  // id, so it needs the worker, has no entry, and shares no id with a panel.
  const panelIds = new Set(contributes.panels.map((panel) => panel.id))
  contributes.doors.forEach((door, index) => {
    const path = `contributes.doors[${index}]`
    if (door.ui === 'surface') {
      if ((door as { entry?: string }).entry !== undefined)
        issues.push({ path: `${path}.entry`, message: 'is not given for a surface door: its worker draws it.' })
      if (manifest.main === undefined)
        issues.push({ path, message: 'a surface door needs a worker (main), which sends what it draws.' })
      if (panelIds.has(door.id))
        issues.push({
          path: `${path}.id`,
          message: `is a panel's id too: the worker serves a surface door and its panels by their ids, so give the door another.`,
        })
    } else if (door.entry === undefined)
      issues.push({
        path: `${path}.entry`,
        message:
          'is required for a door with "ui": "html", which draws its own page in a frame. A door that BuildDog draws with its own controls has "ui": "surface" and no entry.',
      })
    // A frame door's worker may set its sidebar list, which a client then
    // joins across machines. It needs the worker and the sidebar, and a
    // surface door keeps its list in its model instead.
    if ((door as { sidebarFromWorker?: boolean }).sidebarFromWorker === true) {
      const at = `${path}.sidebarFromWorker`
      if (door.ui === 'surface')
        issues.push({
          path: at,
          message:
            'is given only for a door with "ui": "html". A surface door keeps its list in its model at /nav, which its worker sets already.',
        })
      else if (door.sidebar !== true)
        issues.push({ path: at, message: 'needs "sidebar": true, since the list that the worker sets is the sidebar.' })
      else if (manifest.main === undefined)
        issues.push({ path: at, message: 'needs a worker (main), which sets the list with studio.setDoorNav.' })
    }
    // A client merges a surface door's data across machines. It cannot merge
    // a frame, and a merge that names no path says nothing.
    const merge = (door as { merge?: ExtensionDoorMerge }).merge
    if (merge === undefined) return
    if (door.ui !== 'surface')
      issues.push({
        path: `${path}.merge`,
        message:
          'is given only for a door with "ui": "surface". A client merges the data of a door that BuildDog draws with its own controls, and it cannot merge a frame.',
      })
    else if (!merge.lists?.length && !merge.sum?.length)
      issues.push({
        path: `${path}.merge`,
        message:
          'must name at least one path in lists or sum. A merge that names none says nothing, so leave it out of a door that is not merged.',
      })
  })
  const commandIds = new Set(contributes.commands.map((command) => command.id))
  const doorIds = new Set(contributes.doors.map((door) => door.id))
  contributes.menus.forEach((menu, index) => {
    if (!commandIds.has(menu.command)) {
      issues.push({
        path: `contributes.menus[${index}].command`,
        message: `names no contributed command: ${menu.command}.`,
      })
    }
  })
  contributes.topBarItems.forEach((item, index) => {
    const path = `contributes.topBarItems[${index}]`
    if ((item.command === undefined) === (item.door === undefined)) {
      issues.push({ path, message: 'must give exactly one of command and door.' })
    } else if (item.command !== undefined && !commandIds.has(item.command)) {
      issues.push({ path: `${path}.command`, message: `names no contributed command: ${item.command}.` })
    } else if (item.door !== undefined && !doorIds.has(item.door)) {
      issues.push({ path: `${path}.door`, message: `names no contributed door: ${item.door}.` })
    }
  })
  // A replacement runs the worker in place of Studio's own action, so it is a
  // worker command's: a declarative one runs no code of its own to replace
  // anything with. One action is taken over by one command of an extension.
  const replaced = new Set<string>()
  contributes.commands.forEach((command, index) => {
    if (command.replaces === undefined) return
    const path = `contributes.commands[${index}].replaces`
    if (command.action !== undefined)
      issues.push({ path, message: 'cannot go with action: a command that runs a BuildDog action runs no code.' })
    else if (manifest.main === undefined)
      issues.push({ path, message: 'needs a worker (main) to run in place of the BuildDog action.' })
    if (replaced.has(command.replaces))
      issues.push({ path, message: `is already replaced by another command of this extension: ${command.replaces}.` })
    replaced.add(command.replaces)
  })
  // A keybinding or a status bar item runs a command of the extension's own,
  // or one of Studio's: a content extension binds Studio's without code.
  const runnable = (command: string) =>
    commandIds.has(command) || (EXTENSION_COMMAND_ACTIONS as readonly string[]).includes(command)
  contributes.keybindings.forEach((binding, index) => {
    if (!runnable(binding.command))
      issues.push({
        path: `contributes.keybindings[${index}].command`,
        message: `names neither a contributed command nor a BuildDog command action: ${binding.command}.`,
      })
  })
  contributes.statusBarItems.forEach((item, index) => {
    const path = `contributes.statusBarItems[${index}]`
    if (item.text === undefined && item.icon === undefined)
      issues.push({ path, message: 'must give text, an icon, or both.' })
    if (item.command !== undefined && !runnable(item.command))
      issues.push({
        path: `${path}.command`,
        message: `names neither a contributed command nor a BuildDog command action: ${item.command}.`,
      })
  })
  const scopes = new Set<string>()
  contributes.syntaxes.forEach((syntax, index) => {
    if (scopes.has(syntax.scopeName))
      issues.push({
        path: `contributes.syntaxes[${index}].scopeName`,
        message: `duplicate scope: ${syntax.scopeName}.`,
      })
    scopes.add(syntax.scopeName)
  })
  contributes.settings.forEach((setting, index) => {
    for (const problem of settingProblems(setting))
      issues.push({
        path: `contributes.settings[${index}]${problem.field ? `.${problem.field}` : ''}`,
        message: problem.message,
      })
  })
  contributes.customEditors.forEach((editor, index) => {
    if ((editor.extensions?.length ?? 0) + (editor.filenames?.length ?? 0) === 0)
      issues.push({
        path: `contributes.customEditors[${index}]`,
        message: 'must list at least one extension or file name.',
      })
  })
  // An editor is handed a file of the person's workspace to read, so it asks
  // for that as any frame reading files does; saving needs the write too.
  if (contributes.customEditors.length > 0 && !manifest.permissions.includes('workspace-files:read')) {
    issues.push({ path: 'contributes.customEditors', message: 'needs the "workspace-files:read" permission.' })
  }
  contributes.mcpServers.forEach((server, index) => {
    const path = `contributes.mcpServers[${index}]`
    if (server.transport === 'stdio') {
      if (server.command === undefined) issues.push({ path, message: 'a stdio server needs a command.' })
      if (server.url !== undefined) issues.push({ path: `${path}.url`, message: 'is for an http server only.' })
    } else {
      if (server.url === undefined) issues.push({ path, message: 'an http server needs a url.' })
      for (const field of ['command', 'args', 'env'] as const)
        if (server[field] !== undefined)
          issues.push({ path: `${path}.${field}`, message: 'is for a stdio server only.' })
    }
  })
  contributes.events.forEach((subscription, index) => {
    const needed = EXTENSION_EVENT_SPECS[subscription.on].permission
    if (needed !== null && !manifest.permissions.includes(needed))
      issues.push({ path: `contributes.events[${index}].on`, message: `needs the "${needed}" permission.` })
  })
  if (contributes.mcpTools.length > 0 && !manifest.permissions.includes('tools:contribute')) {
    issues.push({ path: 'contributes.mcpTools', message: 'needs the "tools:contribute" permission.' })
  }
  if (contributes.speechProviders.length > 0 && !manifest.permissions.includes('speech:provide')) {
    issues.push({ path: 'contributes.speechProviders', message: 'needs the "speech:provide" permission.' })
  }
  // A provider's two calls are handed different things, so one method cannot serve both.
  contributes.speechProviders.forEach((provider, index) => {
    if (provider.polish !== undefined && provider.polish === provider.transcribe)
      issues.push({
        path: `contributes.speechProviders[${index}].polish`,
        message: 'must name a different method from transcribe.',
      })
  })
  if (contributes.usageLimitsProviders.length > 0 && !manifest.permissions.includes('limits:provide')) {
    issues.push({ path: 'contributes.usageLimitsProviders', message: 'needs the "limits:provide" permission.' })
  }
  // One runtime's reading comes from one provider, so two cannot both cover it.
  const covered = new Map<string, string>()
  contributes.usageLimitsProviders.forEach((provider, index) => {
    if (provider.runtimes.length === 0)
      issues.push({
        path: `contributes.usageLimitsProviders[${index}].runtimes`,
        message: 'must list at least one runtime.',
      })
    for (const runtime of provider.runtimes) {
      const other = covered.get(runtime)
      if (other !== undefined)
        issues.push({
          path: `contributes.usageLimitsProviders[${index}].runtimes`,
          message: `lists "${runtime}", which "${other}" already covers.`,
        })
      else covered.set(runtime, provider.id)
    }
  })
  const engine = manifest.engines.studio.slice(2)
  if (compareBuildDogVersions(engine, EXTENSION_MANIFEST_SINCE) < 0) {
    issues.push({
      path: 'engines.studio',
      message: `must be at least >=${EXTENSION_MANIFEST_SINCE}, the first BuildDog that reads extension.json.`,
    })
  } else if (options.authoring) {
    const newest = newestSinceUsed(manifest)
    if (compareBuildDogVersions(engine, newest) < 0) {
      issues.push({
        path: 'engines.studio',
        message: `must be at least >=${newest}, the newest “since” of the fields it uses.`,
      })
    }
  }
  return issues
}

/** Why `value` is not one a setting may hold, or null: its type, its choices, its range and length. */
export function settingValueProblem(setting: ExtensionSettingContribution, value: unknown): string | null {
  switch (setting.type) {
    case 'string':
      if (typeof value !== 'string') return 'must be text.'
      if (value.length > (setting.maxLength ?? 4096)) return `must be at most ${setting.maxLength ?? 4096} characters.`
      if (!setting.multiline && /[\r\n]/.test(value)) return 'must be one line.'
      break
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number.'
      if (setting.type === 'integer' && !Number.isInteger(value)) return 'must be a whole number.'
      if (setting.minimum !== undefined && value < setting.minimum) return `must be at least ${setting.minimum}.`
      if (setting.maximum !== undefined && value > setting.maximum) return `must be at most ${setting.maximum}.`
      break
    case 'boolean':
      if (typeof value !== 'boolean') return 'must be true or false.'
      break
  }
  if (setting.enum && !setting.enum.includes(value as ExtensionSettingValue))
    return `must be one of: ${setting.enum.map((choice) => JSON.stringify(choice)).join(', ')}.`
  return null
}

function settingProblems(setting: ExtensionSettingContribution): Array<{ field?: string; message: string }> {
  const problems: Array<{ field?: string; message: string }> = []
  const numeric = setting.type === 'number' || setting.type === 'integer'
  if (!numeric && (setting.minimum !== undefined || setting.maximum !== undefined))
    problems.push({ field: 'minimum', message: 'applies to numbers only.' })
  if (setting.type !== 'string' && (setting.maxLength !== undefined || setting.multiline !== undefined))
    problems.push({ field: 'maxLength', message: 'maxLength and multiline apply to strings only.' })
  if (setting.type === 'boolean' && setting.placeholder !== undefined)
    problems.push({ field: 'placeholder', message: 'applies to strings and numbers only.' })
  if (setting.minimum !== undefined && setting.maximum !== undefined && setting.minimum > setting.maximum)
    problems.push({ field: 'minimum', message: 'must not be above maximum.' })
  if (setting.enum) {
    if (setting.type === 'boolean') problems.push({ field: 'enum', message: 'does not apply to true or false.' })
    if (setting.enum.length === 0) problems.push({ field: 'enum', message: 'must list at least one value.' })
    const bare = { ...setting, enum: undefined }
    setting.enum.forEach((choice, index) => {
      const problem = settingValueProblem(bare, choice)
      if (problem) problems.push({ field: `enum[${index}]`, message: problem })
    })
    if (new Set(setting.enum).size !== setting.enum.length)
      problems.push({ field: 'enum', message: 'lists a value twice.' })
  }
  if (setting.enumLabels && setting.enumLabels.length !== (setting.enum?.length ?? -1))
    problems.push({ field: 'enumLabels', message: 'must give one label per enum value.' })
  if (setting.default !== undefined) {
    const problem = settingValueProblem(setting, setting.default)
    if (problem) problems.push({ field: 'default', message: problem })
  }
  return problems
}

/**
 * Each declared setting's value as the extension's code and Settings both
 * read it: the stored one while it still fits the declaration, else its
 * default (a value stored before an update narrowed the setting falls back),
 * else nothing. Keys the extension does not declare are left out.
 */
export function extensionSettingValues(
  settings: readonly ExtensionSettingContribution[],
  stored: Readonly<Record<string, unknown>>,
): Record<string, ExtensionSettingValue> {
  const values: Record<string, ExtensionSettingValue> = {}
  for (const setting of settings) {
    const value = stored[setting.key]
    if (value !== undefined && settingValueProblem(setting, value) === null)
      values[setting.key] = value as ExtensionSettingValue
    else if (setting.default !== undefined) values[setting.key] = setting.default
  }
  return values
}

/** Each declared setting's default, by key: what is read while the person has set none. */
export function extensionSettingDefaults(
  settings: readonly ExtensionSettingContribution[],
): Record<string, ExtensionSettingValue> {
  const defaults: Record<string, ExtensionSettingValue> = {}
  for (const setting of settings) if (setting.default !== undefined) defaults[setting.key] = setting.default
  return defaults
}

function newestSinceUsed(manifest: ExtensionManifest): string {
  let newest = EXTENSION_MANIFEST_SINCE
  const visit = (node: ObjectNode, value: Record<string, unknown>) => {
    for (const [key, field] of Object.entries(node.fields)) {
      const child = value[key]
      if (child === undefined || (Array.isArray(child) && child.length === 0)) continue
      if (compareBuildDogVersions(field.since, newest) > 0) newest = field.since
      const inner = field.node.kind === 'array' ? field.node.items : field.node
      if (inner.kind !== 'object') continue
      for (const item of Array.isArray(child) ? child : [child]) {
        if (isRecord(item)) visit(inner, item)
      }
    }
  }
  visit(EXTENSION_MANIFEST_FIELDS, manifest as unknown as Record<string, unknown>)
  return newest
}

/** Validate a parsed extension.json. Unknown keys are refused at every level. */
export function validateExtensionManifest(
  value: unknown,
  options: ExtensionManifestValidationOptions = {},
): ExtensionManifestResult {
  if (!isRecord(value)) return { ok: false, issues: [{ path: '', message: 'extension.json must be a JSON object.' }] }
  const issues: ManifestIssue[] = []
  const cleaned = validateNode(EXTENSION_MANIFEST_FIELDS, value, '', issues) as Record<string, unknown> | undefined
  if (issues.length > 0 || !cleaned) return { ok: false, issues }
  const contributes = { ...EMPTY_CONTRIBUTIONS(), ...pickKnownPoints(cleaned.contributes) }
  const manifest = {
    ...cleaned,
    permissions: (cleaned.permissions as ExtensionPermission[] | undefined) ?? [],
    contributes,
  } as ExtensionManifest
  const crossIssues = crossFieldIssues(manifest, options)
  return crossIssues.length > 0 ? { ok: false, issues: crossIssues } : { ok: true, manifest }
}

function pickKnownPoints(value: unknown): Partial<ExtensionContributions> {
  if (!isRecord(value)) return {}
  const out: Record<string, unknown> = {}
  for (const point of Object.keys(EMPTY_CONTRIBUTIONS())) if (value[point] !== undefined) out[point] = value[point]
  return out as Partial<ExtensionContributions>
}

/** Parse and validate extension.json's text. */
export function parseExtensionManifest(
  source: string,
  options: ExtensionManifestValidationOptions = {},
): ExtensionManifestResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (error) {
    return {
      ok: false,
      issues: [
        { path: '', message: `extension.json is not JSON: ${error instanceof Error ? error.message : 'parse error'}.` },
      ],
    }
  }
  return validateExtensionManifest(parsed, options)
}

/**
 * Whether Studio can run an extension that asks for `engines.studio`: it reads
 * every field up to `BUILDDOG_EXTENSION_VERSION`.
 */
export function studioReadsManifest(
  manifest: Pick<ExtensionManifest, 'engines'>,
): { ok: true } | { ok: false; message: string } {
  const wanted = manifest.engines.studio.slice(2)
  if (compareBuildDogVersions(wanted, BUILDDOG_EXTENSION_VERSION) <= 0) return { ok: true }
  return {
    ok: false,
    message: `It needs BuildDog ${wanted} or newer, and this BuildDog reads extensions written for ${BUILDDOG_EXTENSION_VERSION}.`,
  }
}

// ── Install keys ────────────────────────────────────────────────────────────

/** The publisher of an extension installed from a folder. */
export const LOCAL_EXTENSION_PUBLISHER = 'local'

const RESERVED_PUBLISHERS = new Set(['sprintengine', 'builddog', 'official', 'local'])
const PUBLISHER_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Publishers only Studio itself may assign: its own, the official catalogue’s and a folder’s. */
export function isReservedExtensionPublisher(publisher: string): boolean {
  return RESERVED_PUBLISHERS.has(publisher) || publisher.startsWith('studio')
}

/** Ids that install only from Studio’s own catalogue. */
export function isReservedExtensionId(id: string): boolean {
  return id.startsWith('studio-') || id.startsWith('builddog-')
}

/** The install key `<publisher>.<id>`: the folder it lives in and the id the Studio protocol names it by. */
export function extensionInstallKey(publisher: string, id: string): string {
  return `${publisher}.${id}`
}

/** A key's two halves, or null for anything that is not one. */
export function parseExtensionInstallKey(key: string): { publisher: string; id: string } | null {
  const dot = key.indexOf('.')
  if (dot <= 0) return null
  const publisher = key.slice(0, dot)
  const id = key.slice(dot + 1)
  if (!PUBLISHER_RE.test(publisher) || publisher.length > 39) return null
  if (!ID_RE.test(id) || id.length > 63 || idCheck(id) !== null) return null
  return { publisher, id }
}

/** Whether a string is an install key. */
export function isExtensionInstallKey(value: unknown): value is string {
  return typeof value === 'string' && parseExtensionInstallKey(value) !== null
}

// ── Generated artefacts ─────────────────────────────────────────────────────

/** The JSON Schema of extension.json, as the SDK ships it in `extension.schema.json`. */
export function extensionManifestJsonSchema(): JsonSchema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://sprintengine.dev/schemas/extension.schema.json',
    ...nodeJsonSchema(EXTENSION_MANIFEST_FIELDS),
    // The worker tier needs its worker.
    allOf: [
      {
        if: { properties: { tier: { const: 'worker' } }, required: ['tier'] },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's own keyword, never awaited
        then: { required: ['main'] },
      },
    ],
  }
}

/** The field reference guide/manifest.md carries between its generated markers. */
export function extensionManifestReference(): string {
  const escape = (text: string) => text.replaceAll('|', '\\|')
  const lines = [
    '| Field | Type | Required | Since | Tier | Description |',
    '|---|---|---|---|---|---|',
    ...referenceRows(EXTENSION_MANIFEST_FIELDS)
      .filter(
        (row) =>
          !row.path.startsWith('contributes.') || !(row.path.slice('contributes.'.length) in EXTENSION_RESERVED_POINTS),
      )
      .map(
        (row) =>
          `| \`${row.path}\` | ${row.type} | ${row.required ? 'yes' : ''} | ${row.since} | ${row.tier ?? ''} | ${escape(row.doc)} |`,
      ),
    '',
    `Reserved, and must be empty for now: ${Object.keys(EXTENSION_RESERVED_POINTS)
      .map((point) => `\`contributes.${point}\``)
      .join(', ')}.`,
    '',
    `Icons: ${EXTENSION_ICONS.map((icon) => `\`${icon}\``).join(', ')}.`,
    '',
    `Command actions: ${EXTENSION_COMMAND_ACTIONS.map((action) => `\`${action}\``).join(', ')}.`,
    '',
    `A worker command may replace (\`replaces\`) each of them but ${EXTENSION_UNREPLACEABLE_ACTIONS.map((action) => `\`${action}\``).join(' and ')}: Settings, where the person switches a replacement off, and the palette, where they find it, stay BuildDog's own.`,
  ]
  return lines.join('\n')
}
