// The components catalogue: every component a surface panel may draw, the
// props each takes, what it may hold, and the limits on one render. Shared by
// the surface reader (which checks each tree before a window draws it), the
// worker's layout builders and the testing kit, so what an author checks and
// what Studio draws cannot disagree.
//
// Props are semantic only: tones, sizes and gaps, never classes, styles or
// colours. A prop Studio does not know, or a value it refuses, is dropped with
// a warning; a component it does not know, or one missing a required prop, is
// drawn as a neutral placeholder. Only structure and the limits refuse a
// render, and then the last good one stays on screen.
//
// Each prop's parser also carries the JSON Schema of what it accepts, so the
// same table writes the catalogue's A2UI document (surface-catalog.ts) and the
// document cannot disagree with the checker.
//
// Plain TypeScript with no dependencies: every client's reader imports it.

/** Caps on one render. Generous for a panel, small enough to check on every render. */
export const COMPONENT_LIMITS = {
  maxNodes: 5000,
  maxDepth: 64,
  /** Approximate size: string lengths plus a fixed cost per node and prop. */
  maxTreeBytes: 512 * 1024,
  maxTextLength: 16 * 1024,
  maxLabelLength: 1024,
  maxPropsPerNode: 32,
  maxSelectOptions: 500,
  maxEventArgs: 8,
  maxCallbackIdLength: 64,
  maxRadioOptions: 50,
  maxTableColumns: 32,
  maxTableRows: 5000,
  /** Items across every level of one Tree, and how deep they nest. */
  maxTreeItems: 2000,
  maxTreeItemDepth: 16,
  /** Items in one Timeline, those in its branches included. */
  maxTimelineItems: 2000,
  maxKeyValueItems: 200,
  /** Markdown and CodeView text. */
  maxDocumentLength: 64 * 1024,
  /** Keys in one object-shaped event argument (a Table's selection). */
  maxEventArgItems: 5000,
} as const

/** Grows with the catalogue, so a panel can feature-detect with `ui.catalog`. */
export const COMPONENT_CATALOG_VERSION = 10

/** The one colour vocabulary. */
export const COMPONENT_TONES = ['neutral', 'accent', 'success', 'warning', 'danger'] as const

/**
 * Icon names a component may take. A name outside the list draws a neutral
 * fallback glyph; the manifest's panel icons are all here.
 */
export const COMPONENT_ICONS = [
  'add',
  'delete',
  'edit',
  'refresh',
  'search',
  'settings',
  'check',
  'close',
  'info',
  'warning',
  'error',
  'open-external',
  'copy',
  'download',
  'play',
  'stop',
  'more',
  'filter',
  'branch',
  'file',
  'folder',
  'terminal',
  'agent',
  'link',
  'rocket',
  'database',
  'extension',
  'chat',
  'schedule',
  'spark',
  'lock',
  'notes',
  // Catalogue 5: the marks a board's lanes and cards carry. A lifecycle glyph
  // and a pull request mark ink themselves in their state's tone.
  'mockup',
  'pull-request',
  'pull-request-merged',
  'pull-request-closed',
  'lifecycle-todo',
  'lifecycle-idea',
  'lifecycle-ready',
  'lifecycle-in-progress',
  'lifecycle-needs-input',
  'lifecycle-blocked',
  'lifecycle-paused',
  'lifecycle-done',
  'lifecycle-failed',
  'lifecycle-archived',
] as const
export type ComponentIconName = (typeof COMPONENT_ICONS)[number]
const ICON_SET: ReadonlySet<string> = new Set(COMPONENT_ICONS)
export function isComponentIcon(name: unknown): name is ComponentIconName {
  return typeof name === 'string' && ICON_SET.has(name)
}

/** The wire-only prop on value controls: the newest edit the panel had handled when it rendered. */
export const COMPONENT_EDIT_PROP = '$edit'

/** What a callback prop looks like on the wire. */
export const COMPONENT_CALLBACK_ID = /^[A-Za-z0-9_.:-]+$/u

// ── Props, checked without a schema library ─────────────────────────────────

/** A JSON Schema fragment, as the catalogue's A2UI document writes it. */
export type JsonSchema = { readonly [keyword: string]: unknown }
type Parsed = { ok: true; value: unknown } | { ok: false }
/** A prop's check, and the JSON Schema of the values it accepts. */
export type Parser = ((value: unknown) => Parsed) & { readonly schema: JsonSchema }
/**
 * One prop: whether it is required, its check, and whether it is an action
 * (a callback in a panel's tree, an A2UI `Action` in a surface). `since` is
 * the catalogue that it came with, where that is later than its component's.
 */
export type PropSpec = { required: boolean; parse: Parser; action?: true; since?: number }

const parser = (schema: JsonSchema, parse: (value: unknown) => Parsed): Parser => Object.assign(parse, { schema })

const ok = (value: unknown): Parsed => ({ ok: true, value })
const no: Parsed = { ok: false }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const str = (options: {
  min?: number
  max: number
  pattern?: RegExp
  check?: (value: string) => boolean
  /** What `check` asks, in words, since a schema cannot say it. */
  checkSays?: string
}): Parser => {
  // A JSON Schema pattern has no flags, and it is read with Unicode semantics, so a pattern here has only `u`:
  // with any other flag the document would not say what the checker does. A build may rewrite a `u` pattern
  // into one with the same meaning and no flag, as the phone's Babel does, so only a flag other than `u` fails.
  if (options.pattern && /[^u]/u.test(options.pattern.flags))
    throw new Error(`The pattern ${options.pattern.source} has flags that a schema cannot carry.`)
  return parser(
    {
      type: 'string',
      ...(options.min ? { minLength: options.min } : {}),
      maxLength: options.max,
      ...(options.pattern ? { pattern: options.pattern.source } : {}),
      ...(options.checkSays ? { description: options.checkSays } : {}),
    },
    (value) =>
      typeof value === 'string' &&
      value.length >= (options.min ?? 0) &&
      value.length <= options.max &&
      (!options.pattern || options.pattern.test(value)) &&
      (!options.check || options.check(value))
        ? ok(value)
        : no,
  )
}

const num = (options: { int?: boolean; min?: number; max?: number; positive?: boolean } = {}): Parser =>
  parser(
    {
      type: options.int ? 'integer' : 'number',
      ...(options.min === undefined ? {} : { minimum: options.min }),
      ...(options.max === undefined ? {} : { maximum: options.max }),
      ...(options.positive ? { exclusiveMinimum: 0 } : {}),
    },
    (value) =>
      typeof value === 'number' &&
      Number.isFinite(value) &&
      (!options.int || Number.isInteger(value)) &&
      (options.min === undefined || value >= options.min) &&
      (options.max === undefined || value <= options.max) &&
      (!options.positive || value > 0)
        ? ok(value)
        : no,
  )

const bool: Parser = parser({ type: 'boolean' }, (value) => (typeof value === 'boolean' ? ok(value) : no))
const nul: Parser = parser({ type: 'null' }, (value) => (value === null ? ok(null) : no))

const oneOf = (values: readonly (string | number)[]): Parser =>
  parser({ enum: [...values] }, (value) =>
    (typeof value === 'string' || typeof value === 'number') && values.includes(value) ? ok(value) : no,
  )

const anyOf = (...parsers: Parser[]): Parser =>
  parser({ anyOf: parsers.map((each) => each.schema) }, (value) => {
    for (const each of parsers) {
      const parsed = each(value)
      if (parsed.ok) return parsed
    }
    return no
  })

const arr = (item: Parser, options: { min?: number; max: number; uniqueBy?: string }): Parser =>
  parser(
    {
      type: 'array',
      items: item.schema,
      ...(options.min ? { minItems: options.min } : {}),
      // Select's options have no cap of their own: the whole render's cap applies (tree.ts).
      ...(options.max === Number.MAX_SAFE_INTEGER ? {} : { maxItems: options.max }),
      ...(options.uniqueBy === undefined ? {} : { description: `Each item's \`${options.uniqueBy}\` is unique.` }),
    },
    (value) => {
      if (!Array.isArray(value) || value.length < (options.min ?? 0) || value.length > options.max) return no
      const out: unknown[] = []
      const seen = new Set<unknown>()
      for (const each of value) {
        const parsed = item(each)
        if (!parsed.ok) return no
        if (options.uniqueBy !== undefined) {
          const key = (parsed.value as Record<string, unknown>)[options.uniqueBy]
          if (seen.has(key)) return no
          seen.add(key)
        }
        out.push(parsed.value)
      }
      return ok(out)
    },
  )

function objectSchema(fields: Record<string, PropSpec>): JsonSchema {
  const required = Object.entries(fields)
    .filter(([, field]) => field.required)
    .map(([name]) => name)
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.parse.schema])),
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  }
}

/** A strict object: an unknown field, or a field its parser refuses, refuses it whole. */
const obj = (fields: Record<string, PropSpec>): Parser =>
  parser(objectSchema(fields), (value) => {
    if (!isPlainObject(value)) return no
    const out: Record<string, unknown> = {}
    for (const [name, item] of Object.entries(value)) {
      if (item === undefined) continue
      const field = fields[name]
      if (!field || !Object.hasOwn(fields, name)) return no
      const parsed = field.parse(item)
      if (!parsed.ok) return no
      out[name] = parsed.value
    }
    for (const [name, field] of Object.entries(fields)) if (field.required && !Object.hasOwn(out, name)) return no
    return ok(out)
  })

const record = (key: Parser, item: Parser, max: number): Parser =>
  parser(
    { type: 'object', propertyNames: key.schema, additionalProperties: item.schema, maxProperties: max },
    (value) => {
      if (!isPlainObject(value)) return no
      const entries = Object.entries(value)
      if (entries.length > max) return no
      const out: Record<string, unknown> = {}
      for (const [name, each] of entries) {
        if (!key(name).ok) return no
        const parsed = item(each)
        if (!parsed.ok) return no
        out[name] = parsed.value
      }
      return ok(out)
    },
  )

const opt = (parse: Parser): PropSpec => ({ required: false, parse })
const req = (parse: Parser): PropSpec => ({ required: true, parse })
const since = (catalogue: number, prop: PropSpec): PropSpec => ({ ...prop, since: catalogue })

const L = COMPONENT_LIMITS
const label = str({ max: L.maxLabelLength })
const requiredLabel = str({ min: 1, max: L.maxLabelLength })
const text = str({ max: L.maxTextLength })
const icon = str({ max: 64, pattern: /^[a-z0-9-]{1,64}$/u })
const callback: PropSpec = {
  ...opt(obj({ $callback: req(str({ min: 1, max: L.maxCallbackIdLength, pattern: COMPONENT_CALLBACK_ID })) })),
  action: true,
}
const flag = opt(bool)
const gap = opt(oneOf(['none', 'xs', 'sm', 'md', 'lg']))
const align = opt(oneOf(['start', 'center', 'end', 'stretch']))
const justify = opt(oneOf(['start', 'center', 'end', 'between']))
const tone = opt(oneOf(COMPONENT_TONES))
const size = opt(oneOf(['xs', 'sm', 'md']))
const variant = opt(oneOf(['solid', 'outline', 'ghost']))
const maxHeight = opt(oneOf(['sm', 'md', 'lg', 'none']))
const itemKey = str({ min: 1, max: L.maxLabelLength })
const editAck = { [COMPONENT_EDIT_PROP]: opt(num({ int: true, min: 0, max: Number.MAX_SAFE_INTEGER })) }

/** One site that a SecretField's value may be sent to: an https origin as a browser writes it, with no path. */
const secretSite = str({ max: 253 + 14, pattern: /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/u })
/** The name that a secret is kept under, as the extension's secrets service takes it. */
const secretName = str({ min: 1, max: 64, pattern: /^[A-Za-z0-9][A-Za-z0-9._-]*$/u })

/** How a `RelativeTime` reads: `long` "5 minutes ago", `short` "5m ago", `duration` "5m". */
export const RELATIVE_TIME_FORMATS = ['long', 'short', 'duration'] as const
export type RelativeTimeFormat = (typeof RELATIVE_TIME_FORMATS)[number]
const relativeCell = obj({
  type: req(oneOf(['relative'])),
  at: req(num()),
  format: opt(oneOf(RELATIVE_TIME_FORMATS)),
})

// An image file inside the extension: relative, `/`-separated, no `.` or `..`, never a URL.
const IMAGE_FILE = /\.(?:png|jpe?g|webp)$/iu
export function isComponentImagePath(path: string): boolean {
  return (
    IMAGE_FILE.test(path) &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(path) &&
    !/[\\\0?#]/u.test(path) &&
    path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
  )
}

/** Widths below which a Table column with `hideBelow` drops out (CSS pixels). */
export const TABLE_BREAKPOINTS = { sm: 360, md: 480 } as const

export type TreeItemData = {
  key: string
  label: string
  description?: string
  icon?: string
  disabled?: boolean
  hasChildren?: boolean
  children?: TreeItemData[]
}

const treeItemFields: Record<string, PropSpec> = {
  key: req(itemKey),
  label: req(requiredLabel),
  description: opt(label),
  icon: opt(icon),
  disabled: flag,
  hasChildren: flag,
  children: opt(
    parser({ type: 'array', items: { $ref: '#/$defs/TreeItem' } }, (value) => (Array.isArray(value) ? ok(value) : no)),
  ),
}

/** A Tree's items, iteratively: no stack for a deep list; over its caps or keys repeated, refused. */
const treeItems: Parser = parser(
  {
    type: 'array',
    items: { $ref: '#/$defs/TreeItem' },
    description: `At most ${L.maxTreeItems} items across every level, ${L.maxTreeItemDepth} levels deep, and each key once.`,
  },
  (raw) => {
    if (!Array.isArray(raw)) return no
    const root: TreeItemData[] = []
    const keys = new Set<string>()
    const pending: { raw: unknown[]; out: TreeItemData[]; depth: number }[] = [{ raw, out: root, depth: 1 }]
    let count = 0
    const parseItem = obj(treeItemFields)
    for (let level = pending.pop(); level; level = pending.pop()) {
      if (level.depth > L.maxTreeItemDepth) return no
      for (const entry of level.raw) {
        if (++count > L.maxTreeItems) return no
        const parsed = parseItem(entry)
        if (!parsed.ok) return no
        const { children, ...fields } = parsed.value as TreeItemData & { children?: unknown[] }
        if (keys.has(fields.key)) return no
        keys.add(fields.key)
        const item: TreeItemData = fields
        level.out.push(item)
        if (children) {
          item.children = []
          pending.push({ raw: children, out: item.children, depth: level.depth + 1 })
        }
      }
    }
    return ok(root)
  },
)

// Box lengths: pixels 0–4096 or a whole percent. Nothing else reaches the window's CSS.
const boxLength = opt(anyOf(num({ min: 0, max: 4096 }), str({ max: 4, pattern: /^(100|[1-9]?[0-9])%$/u })))

/**
 * What a component holds: `inline` is text plus Text, Link, Code, Badge,
 * RelativeTime, Icon and AgentIcon; `items` and `tabs` hold only ListItem and
 * Tab; `lanes` holds only Lane, and `lane` only BoardCard and LaneFoot; `menu`
 * holds MenuItem and the one Button or IconButton that opens it.
 */
export type ComponentChildPolicy = 'none' | 'text' | 'inline' | 'items' | 'tabs' | 'lanes' | 'lane' | 'menu' | 'any'

/** A board's card ids and lane ids: short, and safe to name in a move. */
const boardId = str({ min: 1, max: 128, pattern: /^[A-Za-z0-9_.:@/#-]+$/u })
/** An agent runtime's id, as BuildDog names its runtimes (`claude-code`, `codex`). */
const runtimeId = str({ min: 1, max: 64, pattern: /^[a-z0-9][a-z0-9-]{0,63}$/u })
const count = opt(num({ int: true, min: 0, max: 1_000_000 }))
/** A moment, in milliseconds since 1970 UTC: one meaning in every time zone. Any moment a Date can hold. */
const instant = num({ int: true, min: -8.64e15, max: 8.64e15 })

/**
 * What is wrong with a component's props as a whole, in a sentence that an
 * author can act on, or null. It reads only the props that it is given, so a
 * layout can ask it about the props that are written as themselves.
 */
export type ComponentCheck = (props: Readonly<Record<string, unknown>>) => string | null
type Entry = { props: Record<string, PropSpec>; children: ComponentChildPolicy; since: number; check?: ComponentCheck }
const entry = (
  props: Record<string, PropSpec>,
  children: ComponentChildPolicy,
  since = 1,
  check?: ComponentCheck,
): Entry => ({
  props,
  children,
  since,
  ...(check ? { check } : {}),
})

// ── Catalogue 8: charts ─────────────────────────────────────────────────────

/** How a Chart draws its series. `stacked` piles an area's or a bar's series on each other. */
export const CHART_KINDS = ['line', 'area', 'bar'] as const
/**
 * The most series in one Chart: the design system's eight chart colours,
 * which are never cycled. A ninth series is folded into another or drawn in a
 * second chart.
 */
export const CHART_MAX_SERIES = 8
/** The states of a step in Steps. */
export const STEP_STATES = ['pending', 'current', 'done', 'failed', 'blocked', 'skipped'] as const
const MAX_STEPS = 100

/** A field of a chart's record: a short name, as a Table's column key is. */
const fieldKey = str({ min: 1, max: 64 })
/** A unit after a number, such as `ms`, `%` or `PRs`. */
const unit = str({ min: 1, max: 16 })

const chartSeries = obj({ key: req(fieldKey), label: req(requiredLabel) })

/**
 * A Chart's records: one for each place along its axis. A chart draws at most
 * as many records as a Table has rows, and its check says so in a sentence
 * (chartProblem) rather than as an invalid prop.
 */
const chartData = arr(record(fieldKey, anyOf(label, num(), nul), L.maxTableColumns), {
  max: Number.MAX_SAFE_INTEGER,
})

function quoted(value: unknown): string {
  return JSON.stringify(value)?.slice(0, 64) ?? String(value)
}

/** A Sparkline's values against the cap that a chart's records have. */
function sparklineProblem(props: Readonly<Record<string, unknown>>): string | null {
  if (!Array.isArray(props.values) || props.values.length <= L.maxTableRows) return null
  return `it has ${props.values.length} values, and a sparkline draws at most ${L.maxTableRows}: sum them into wider steps, or draw the latest ${L.maxTableRows}`
}

/** A Chart's data against its `x` and its series, in a sentence for the author. */
function chartProblem(props: Readonly<Record<string, unknown>>): string | null {
  const series = Array.isArray(props.series) ? (props.series as Array<{ key: string }>) : null
  const x = typeof props.x === 'string' ? props.x : null
  if (series && series.length > CHART_MAX_SERIES)
    return `it has ${series.length} series, and a chart draws at most ${CHART_MAX_SERIES}: fold the smallest into one, or draw a second chart`
  if (series && x !== null && series.some((each) => each.key === x))
    return `the field "${x}" is both its x and a series; x names the field that places each record along the axis`
  if (!Array.isArray(props.data)) return null
  const data = props.data as Array<Record<string, unknown>>
  if (data.length > L.maxTableRows)
    return `it has ${data.length} records, and a chart draws at most ${L.maxTableRows}: sum them into wider steps, such as weeks for days, or draw the latest ${L.maxTableRows}`
  for (let index = 0; index < data.length; index++) {
    const record = data[index]!
    if (x !== null) {
      const at = record[x]
      if (at === undefined || at === null) return `data[${index}] has no "${x}", the field that x names`
    }
    for (const each of series ?? []) {
      const value = record[each.key]
      if (value !== undefined && value !== null && typeof value !== 'number')
        return `data[${index}].${each.key} is ${quoted(value)}, and a series value is a number, or null for none`
    }
  }
  return null
}

// ── Catalogue 10: the timeline ──────────────────────────────────────────────

/** What an item of a Timeline is: a step of the work, something that joined it from outside, or the head of a side line. */
export const TIMELINE_ITEM_KINDS = ['step', 'note', 'branch'] as const
/** How an item of a Timeline stands. `abandoned` is a dead end: work that was given up. */
export const TIMELINE_ITEM_STATES = ['pending', 'running', 'done', 'failed', 'abandoned'] as const
export const TIMELINE_LAYOUTS = ['auto', 'list', 'graph'] as const

export type TimelineItemData = {
  key: string
  title: string
  description?: string
  icon?: string
  kind?: (typeof TIMELINE_ITEM_KINDS)[number]
  branch?: string
  state?: (typeof TIMELINE_ITEM_STATES)[number]
  added?: number
  removed?: number
  startedAt?: number
  endedAt?: number
}

const timelineItemFields: Record<string, PropSpec> = {
  key: req(itemKey),
  title: req(requiredLabel),
  description: opt(label),
  icon: opt(icon),
  kind: opt(oneOf(TIMELINE_ITEM_KINDS)),
  branch: opt(itemKey),
  state: opt(oneOf(TIMELINE_ITEM_STATES)),
  added: count,
  removed: count,
  startedAt: opt(instant),
  endedAt: opt(instant),
}
const timelineItem = parser({ $ref: '#/$defs/TimelineItem' }, obj(timelineItemFields))

/**
 * Schemas that the catalogue's props name by reference, for the A2UI
 * document's `$defs`, which are also the types that an author builds the data
 * with: a Tree's item, which holds items of its own, and a Timeline's.
 */
export const COMPONENT_SCHEMA_DEFS: Readonly<Record<string, JsonSchema>> = {
  TreeItem: objectSchema(treeItemFields),
  TimelineItem: objectSchema(timelineItemFields),
}

/** A Timeline's items against its cap and its keys, in a sentence for the author. */
function timelineProblem(props: Readonly<Record<string, unknown>>): string | null {
  if (!Array.isArray(props.items)) return null
  const items = props.items as TimelineItemData[]
  if (items.length > L.maxTimelineItems)
    return `it has ${items.length} items, and a timeline draws at most ${L.maxTimelineItems}: join small steps into one, or give the latest ${L.maxTimelineItems}`
  const keys = new Set<string>()
  for (const { key } of items) {
    if (keys.has(key)) return `two of its items have the key ${quoted(key)}, and each item needs a key of its own`
    keys.add(key)
  }
  return null
}

export const COMPONENT_CATALOG = {
  Stack: entry({ gap, align }, 'any'),
  Row: entry({ gap, align, justify, wrap: flag }, 'any'),
  Text: entry(
    { tone, muted: flag, size, weight: opt(oneOf(['regular', 'medium', 'semibold'])), truncate: flag },
    'inline',
  ),
  Heading: entry({ level: opt(oneOf([1, 2, 3])) }, 'inline'),
  Button: entry(
    { variant, tone, size, icon: opt(icon), tooltip: opt(label), disabled: flag, onPress: callback },
    'text',
  ),
  IconButton: entry(
    {
      icon: req(icon),
      label: req(requiredLabel),
      tooltip: opt(label),
      variant,
      tone,
      size,
      disabled: flag,
      onPress: callback,
    },
    'none',
  ),
  Badge: entry({ tone }, 'text'),
  Card: entry({ title: opt(label), description: opt(label) }, 'any'),
  List: entry({ label: opt(label) }, 'items'),
  ListItem: entry(
    {
      title: opt(label),
      description: opt(label),
      icon: opt(icon),
      current: flag,
      disabled: flag,
      onPress: callback,
    },
    'any',
  ),
  Input: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      value: opt(text),
      defaultValue: opt(text),
      placeholder: opt(label),
      type: opt(oneOf(['text', 'search', 'password'])),
      maxLength: opt(num({ int: true, positive: true, max: L.maxTextLength })),
      invalid: flag,
      disabled: flag,
      onChange: callback,
      onSubmit: callback,
      ...editAck,
    },
    'none',
  ),
  Switch: entry(
    {
      label: req(requiredLabel),
      checked: flag,
      defaultChecked: flag,
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
  ),
  Select: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      value: opt(label),
      defaultValue: opt(label),
      placeholder: opt(label),
      // Over its cap the whole render is refused (tree.ts), as the limits say.
      options: req(
        arr(obj({ value: req(requiredLabel), label: req(requiredLabel), disabled: flag }), {
          max: Number.MAX_SAFE_INTEGER,
        }),
      ),
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
  ),
  Separator: entry({ orientation: opt(oneOf(['horizontal', 'vertical'])) }, 'none'),
  Progress: entry({ label: req(requiredLabel), labelHidden: flag, value: opt(num({ min: 0, max: 100 })) }, 'none'),
  Spinner: entry({ label: req(requiredLabel), labelHidden: flag }, 'none'),
  EmptyState: entry({ title: req(requiredLabel), description: opt(label), icon: opt(icon) }, 'any'),
  Link: entry(
    {
      // The window opens it in the system browser, never in Studio: no `javascript:` or `file:`.
      // Spelled out in either case, since the catalogue's document carries a pattern without flags.
      href: opt(str({ max: 2048, pattern: /^(?:[Hh][Tt][Tt][Pp][Ss]?:\/\/|[Mm][Aa][Ii][Ll][Tt][Oo]:)/u })),
      onPress: callback,
    },
    'text',
  ),
  Code: entry({ block: flag }, 'text'),
  // ── Catalogue 2 ──
  Textarea: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      value: opt(text),
      defaultValue: opt(text),
      placeholder: opt(label),
      rows: opt(num({ int: true, min: 2, max: 20 })),
      maxLength: opt(num({ int: true, positive: true, max: L.maxTextLength })),
      invalid: flag,
      disabled: flag,
      onChange: callback,
      onSubmit: callback,
      ...editAck,
    },
    'none',
    2,
  ),
  Checkbox: entry(
    {
      label: req(requiredLabel),
      description: opt(label),
      checked: flag,
      defaultChecked: flag,
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
    2,
  ),
  RadioGroup: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      value: opt(label),
      defaultValue: opt(label),
      options: req(
        arr(
          obj({
            value: req(requiredLabel),
            label: req(requiredLabel),
            description: opt(label),
            disabled: flag,
          }),
          { max: L.maxRadioOptions },
        ),
      ),
      orientation: opt(oneOf(['vertical', 'horizontal'])),
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
    2,
  ),
  Slider: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      value: opt(num()),
      defaultValue: opt(num()),
      min: opt(num()),
      max: opt(num()),
      step: opt(num({ positive: true })),
      showValue: flag,
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
    2,
  ),
  Field: entry({ label: req(requiredLabel), description: opt(label), error: opt(label), required: flag }, 'any', 2),
  Tabs: entry(
    { label: req(requiredLabel), value: opt(label), defaultValue: opt(label), onChange: callback, ...editAck },
    'tabs',
    2,
  ),
  Tab: entry({ value: req(requiredLabel), label: req(requiredLabel), icon: opt(icon), disabled: flag }, 'any', 2),
  Collapsible: entry(
    {
      title: req(requiredLabel),
      description: opt(label),
      open: flag,
      defaultOpen: flag,
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'any',
    2,
  ),
  Toolbar: entry({ label: req(requiredLabel), gap }, 'any', 2),
  Grid: entry(
    {
      columns: opt(num({ int: true, min: 1, max: 6 })),
      minItemWidth: opt(oneOf(['xs', 'sm', 'md', 'lg'])),
      gap,
    },
    'any',
    2,
  ),
  Table: entry(
    {
      label: req(requiredLabel),
      columns: req(
        arr(
          obj({
            key: req(str({ min: 1, max: 64 })),
            label: req(requiredLabel),
            align: opt(oneOf(['start', 'center', 'end'])),
            width: opt(oneOf(['auto', 'xs', 'sm', 'md', 'lg'])),
            minWidth: opt(oneOf(['auto', 'xs', 'sm', 'md'])),
            hideBelow: opt(oneOf(['sm', 'md'])),
            sortable: flag,
          }),
          { min: 1, max: L.maxTableColumns, uniqueBy: 'key' },
        ),
      ),
      rows: req(
        arr(
          obj({
            key: req(itemKey),
            cells: req(
              record(str({ min: 1, max: 64 }), anyOf(label, num(), bool, nul, relativeCell), L.maxTableColumns),
            ),
            disabled: flag,
          }),
          { max: L.maxTableRows, uniqueBy: 'key' },
        ),
      ),
      sort: opt(obj({ column: req(str({ min: 1, max: 64 })), direction: req(oneOf(['asc', 'desc'])) })),
      selectionMode: opt(oneOf(['none', 'single', 'multiple'])),
      selected: opt(arr(itemKey, { max: L.maxTableRows })),
      defaultSelected: opt(arr(itemKey, { max: L.maxTableRows })),
      hasMore: flag,
      loading: flag,
      emptyText: opt(label),
      maxHeight,
      onSortChange: callback,
      onSelectionChange: callback,
      onRowAction: callback,
      onLoadMore: callback,
      ...editAck,
    },
    'none',
    2,
  ),
  Tree: entry(
    {
      label: req(requiredLabel),
      items: req(treeItems),
      selected: opt(label),
      defaultSelected: opt(label),
      expanded: opt(arr(itemKey, { max: L.maxTreeItems })),
      defaultExpanded: opt(arr(itemKey, { max: L.maxTreeItems })),
      maxHeight,
      onSelect: callback,
      onToggle: callback,
      onAction: callback,
      ...editAck,
    },
    'none',
    2,
  ),
  Markdown: entry({ content: req(str({ max: L.maxDocumentLength })) }, 'none', 2),
  CodeView: entry(
    {
      code: req(str({ max: L.maxDocumentLength })),
      language: opt(str({ max: 64, pattern: /^[A-Za-z0-9_+#.-]{1,64}$/u })),
      label: opt(label),
      lineNumbers: flag,
      wrap: flag,
      maxHeight,
    },
    'none',
    2,
  ),
  Image: entry(
    {
      src: req(
        str({
          min: 1,
          max: 512,
          check: isComponentImagePath,
          checkSays:
            'A PNG, JPEG or WebP file inside the extension, by a relative path, never a URL. A surface panel does not draw the file yet: it shows an empty frame in its place, which a screen reader names by `alt`.',
        }),
      ),
      alt: req(label),
      size: opt(oneOf(['xs', 'sm', 'md', 'lg', 'full'])),
      fit: opt(oneOf(['contain', 'cover'])),
      rounded: flag,
    },
    'none',
    2,
  ),
  KeyValue: entry(
    {
      label: opt(label),
      items: req(
        arr(
          obj({
            label: req(requiredLabel),
            value: req(anyOf(label, num(), bool, nul)),
            tone,
            code: flag,
          }),
          { max: L.maxKeyValueItems },
        ),
      ),
    },
    'none',
    2,
  ),
  Callout: entry({ tone, title: opt(label), icon: opt(icon) }, 'any', 2),
  Skeleton: entry(
    {
      shape: opt(oneOf(['text', 'block', 'circle'])),
      lines: opt(num({ int: true, min: 1, max: 10 })),
      label: opt(label),
    },
    'none',
    2,
  ),
  // ── Catalogue 3 ──
  RelativeTime: entry({ at: req(num()), format: opt(oneOf(RELATIVE_TIME_FORMATS)), tone, muted: flag }, 'none', 3),
  // ── Catalogue 4 ──
  Box: entry(
    {
      direction: opt(oneOf(['row', 'column'])),
      gap,
      padding: gap,
      paddingX: gap,
      paddingY: gap,
      margin: gap,
      align,
      justify,
      wrap: flag,
      grow: flag,
      shrink: flag,
      width: boxLength,
      height: boxLength,
      minWidth: boxLength,
      minHeight: boxLength,
      maxWidth: boxLength,
      maxHeight: boxLength,
      columns: opt(num({ int: true, min: 1, max: 6 })),
      scroll: opt(oneOf(['x', 'y', 'both'])),
      border: opt(anyOf(bool, oneOf(COMPONENT_TONES))),
      radius: opt(oneOf(['none', 'sm', 'md', 'lg', 'full'])),
      background: opt(oneOf(['none', 'muted', 'card', ...COMPONENT_TONES])),
    },
    'any',
    4,
  ),
  // ── Catalogue 5 ──
  // `layout`: its lanes side by side, or as the groups of one list.
  Board: entry(
    { label: req(requiredLabel), layout: since(9, opt(oneOf(['lanes', 'list']))), onMove: callback, ...editAck },
    'lanes',
    5,
  ),
  Lane: entry(
    {
      id: req(boardId),
      title: req(requiredLabel),
      count,
      icon: opt(icon),
      emptyText: opt(label),
      acceptsDrop: flag,
      // Whether its group starts open while the board is a list.
      defaultOpen: since(9, flag),
    },
    'lane',
    5,
  ),
  LaneFoot: entry({}, 'any', 5),
  BoardCard: entry(
    {
      id: req(boardId),
      title: req(requiredLabel),
      description: opt(label),
      selected: flag,
      draggable: flag,
      onPress: callback,
    },
    'inline',
    5,
  ),
  AgentIcon: entry({ cli: req(runtimeId), model: opt(str({ min: 1, max: 128 })) }, 'none', 5),
  Icon: entry({ name: req(icon), label: opt(label), tone }, 'none', 5),
  StackedProgress: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      done: req(num({ int: true, min: 0, max: 1_000_000 })),
      inReview: count,
      inProgress: count,
      remaining: count,
    },
    'none',
    5,
  ),
  // ── Catalogue 6 ──
  // The app's own agent and model picker: the window lists the runtimes and
  // their models, and the panel hears only the choice the person makes.
  AgentPicker: entry(
    {
      label: req(requiredLabel),
      cli: opt(runtimeId),
      model: opt(str({ min: 1, max: 128 })),
      effort: opt(str({ min: 1, max: 64, pattern: /^[A-Za-z0-9_.:-]+$/u })),
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
    6,
  ),
  // A menu of actions. It opens from its one Button or IconButton, or, with
  // none, it is the context menu of the BoardCard or ListItem that holds it.
  // `open` may be the panel's: the window opens and closes the menu at once
  // and reports each change through `onOpenChange`, numbered. A context menu
  // opens at the pointer, so it keeps its open state in the window.
  Menu: entry({ label: req(requiredLabel), open: flag, onOpenChange: callback, ...editAck }, 'menu', 6),
  MenuItem: entry(
    {
      label: req(requiredLabel),
      icon: opt(icon),
      tone: opt(oneOf(['neutral', 'danger'])),
      disabled: flag,
      onSelect: callback,
    },
    'none',
    6,
  ),
  // A dialog over the panel, drawn with the app's modal. `open` is a value the
  // window owns while the person closes it: a close goes out numbered. Its
  // ways out are always there, so `onClose` is required, as a Drawer's is.
  Dialog: entry(
    {
      title: req(requiredLabel),
      open: flag,
      onClose: { ...callback, required: true },
      confirmLabel: opt(label),
      confirmTone: opt(oneOf(['accent', 'danger'])),
      onConfirm: callback,
      cancelLabel: opt(label),
      ...editAck,
    },
    'any',
    6,
  ),
  // A drawer over the panel, drawn with the app's drawer. Its three ways out
  // (Escape, the scrim, the close button) are always there, so `onClose` is
  // required: one the person could not close would be a trap in the panel.
  Drawer: entry(
    {
      title: req(requiredLabel),
      open: flag,
      // Beside the panel's content where there is room for both.
      placement: since(9, opt(oneOf(['over', 'beside']))),
      onClose: { ...callback, required: true },
      ...editAck,
    },
    'any',
    6,
  ),
  // A moment, typed as a day and a time of day in the zone of the person's
  // machine, with the controls of the app's own schedule editor. The value is
  // the instant, or null for none.
  DateTimeInput: entry(
    {
      label: req(requiredLabel),
      labelHidden: flag,
      value: opt(anyOf(instant, nul)),
      defaultValue: opt(anyOf(instant, nul)),
      min: opt(instant),
      max: opt(instant),
      invalid: flag,
      disabled: flag,
      onChange: callback,
      ...editAck,
    },
    'none',
    6,
  ),
  // ── Catalogue 8 ──
  // A chart of one to eight series over the records of `data`, drawn by
  // BuildDog with its axis, legend and readout in the chart colours.
  Chart: entry(
    {
      label: req(requiredLabel),
      kind: opt(oneOf(CHART_KINDS)),
      stacked: flag,
      data: req(chartData),
      x: req(fieldKey),
      series: req(arr(chartSeries, { min: 1, max: Number.MAX_SAFE_INTEGER, uniqueBy: 'key' })),
      unit: opt(unit),
      height: opt(oneOf(['sm', 'md', 'lg'])),
    },
    'none',
    8,
    chartProblem,
  ),
  // One figure: what it measures, its value, and how it changed.
  Stat: entry(
    {
      label: req(requiredLabel),
      value: req(anyOf(label, num())),
      unit: opt(unit),
      change: opt(anyOf(num(), str({ min: 1, max: 32 }))),
      tone,
      caption: opt(label),
    },
    'none',
    8,
  ),
  // A small trend with no axis.
  Sparkline: entry(
    {
      label: req(requiredLabel),
      values: req(arr(anyOf(num(), nul), { max: Number.MAX_SAFE_INTEGER })),
      area: flag,
      tone,
    },
    'none',
    8,
    sparklineProblem,
  ),
  // A sequence of steps, each in its state: a run's stages.
  Steps: entry(
    {
      label: req(requiredLabel),
      steps: req(
        arr(
          obj({
            key: req(itemKey),
            label: req(requiredLabel),
            state: req(oneOf(STEP_STATES)),
            description: opt(label),
          }),
          { max: MAX_STEPS, uniqueBy: 'key' },
        ),
      ),
      orientation: opt(oneOf(['vertical', 'horizontal'])),
    },
    'none',
    8,
  ),
  // ── Catalogue 9 ──
  // A box for a password or an API key, which saves into the extension's own
  // secrets. BuildDog draws the line that says where the value goes, sends it
  // apart from every action, and tells the panel only that it was saved. So
  // it has no value and no change, and its `onSaved` carries nothing.
  SecretField: entry(
    {
      label: req(requiredLabel),
      name: req(secretName),
      sites: req(arr(secretSite, { min: 1, max: 16 })),
      placeholder: opt(label),
      saved: flag,
      disabled: flag,
      onSaved: { ...callback, required: true },
    },
    'none',
    9,
  ),
  // ── Catalogue 10 ──
  // What was done, in order, with side lines that branch off and come back.
  Timeline: entry(
    {
      label: req(requiredLabel),
      items: req(arr(timelineItem, { max: Number.MAX_SAFE_INTEGER })),
      selected: opt(label),
      defaultSelected: opt(label),
      layout: opt(oneOf(TIMELINE_LAYOUTS)),
      follow: flag,
      maxHeight,
      onSelect: callback,
      ...editAck,
    },
    'none',
    10,
    timelineProblem,
  ),
} as const satisfies Record<string, Entry>

export type ComponentName = keyof typeof COMPONENT_CATALOG

/**
 * Props that every component takes beside its own. A component with
 * `visible: false` is checked like any other and then left out of what is
 * drawn, with everything it holds.
 */
export const COMPONENT_COMMON_PROPS: Readonly<Record<string, PropSpec>> = { visible: flag }

export const COMPONENT_NAMES = Object.keys(COMPONENT_CATALOG) as ComponentName[]

export function isComponentName(name: unknown): name is ComponentName {
  return typeof name === 'string' && Object.hasOwn(COMPONENT_CATALOG, name)
}

/** Each component's prop names, the common ones included. */
export function componentPropNames(name: ComponentName): string[] {
  return [
    ...Object.keys(COMPONENT_CATALOG[name].props).filter((prop) => prop !== COMPONENT_EDIT_PROP),
    ...Object.keys(COMPONENT_COMMON_PROPS),
  ]
}

export const COMPONENT_INLINE: ReadonlySet<string> = new Set<ComponentName>([
  'Text',
  'Link',
  'Code',
  'Badge',
  'RelativeTime',
  'Icon',
  'AgentIcon',
])

/** Controls a pressable ListItem, or any BoardCard, may not hold: one row or card, one press target. */
export const COMPONENT_INTERACTIVE: ReadonlySet<string> = new Set<ComponentName>([
  'Button',
  'IconButton',
  'Input',
  'Switch',
  'Select',
  'Link',
  'ListItem',
  'Textarea',
  'Checkbox',
  'RadioGroup',
  'Slider',
  'Tabs',
  'Collapsible',
  'Table',
  'Tree',
  'Timeline',
  'Markdown',
  'Board',
  'BoardCard',
  'AgentPicker',
  'Dialog',
  'Drawer',
  'DateTimeInput',
  'SecretField',
])

/** The child types a slot holds; each of them lives only in a parent with that slot. */
export const COMPONENT_SLOT_CHILDREN = {
  items: ['ListItem'],
  tabs: ['Tab'],
  lanes: ['Lane'],
  lane: ['BoardCard', 'LaneFoot'],
  menu: ['MenuItem'],
} as const satisfies Partial<Record<ComponentChildPolicy, readonly ComponentName[]>>

/** What opens a Menu: its one Button or IconButton, the only other thing it holds. */
export const COMPONENT_MENU_TRIGGERS: ReadonlySet<string> = new Set<ComponentName>(['Button', 'IconButton'])

/** What a Menu with no trigger is the context menu of: it must be one of their direct children. */
export const COMPONENT_CONTEXT_MENU_HOSTS: ReadonlySet<string> = new Set<ComponentName>(['BoardCard', 'ListItem'])

/** The one parent each slot child lives in. */
export const COMPONENT_SLOT_PARENT = {
  ListItem: 'List',
  Tab: 'Tabs',
  Lane: 'Board',
  BoardCard: 'Lane',
  LaneFoot: 'Lane',
  MenuItem: 'Menu',
} as const satisfies Partial<Record<ComponentName, ComponentName>>

/**
 * Controls whose value Studio owns while the person edits: the prop holding
 * the value and the callback reporting each edit. The surface reader tags
 * the tree with the edits that it has (`$edit`), so the window can tell an
 * echo of what the person typed from a deliberate reset.
 */
export const COMPONENT_VALUE_CONTROLS = {
  Input: { value: 'value', change: 'onChange' },
  Textarea: { value: 'value', change: 'onChange' },
  Switch: { value: 'checked', change: 'onChange' },
  Checkbox: { value: 'checked', change: 'onChange' },
  Select: { value: 'value', change: 'onChange' },
  RadioGroup: { value: 'value', change: 'onChange' },
  Slider: { value: 'value', change: 'onChange' },
  Tabs: { value: 'value', change: 'onChange' },
  Collapsible: { value: 'open', change: 'onChange' },
  Table: { value: 'selected', change: 'onSelectionChange' },
  Tree: { value: 'selected', change: 'onSelect' },
  Timeline: { value: 'selected', change: 'onSelect' },
  DateTimeInput: { value: 'value', change: 'onChange' },
} as const satisfies Partial<Record<ComponentName, { value: string; change: string }>>

export function componentValueControl(type: string): { value: string; change: string } | null {
  return Object.hasOwn(COMPONENT_VALUE_CONTROLS, type)
    ? COMPONENT_VALUE_CONTROLS[type as keyof typeof COMPONENT_VALUE_CONTROLS]
    : null
}

/**
 * The callback whose events the surface reader counts and reports back as
 * `$edit`: a value control's change, an AgentPicker's choice, and a Board's
 * `onMove`.
 */
export function componentEditCallback(type: string): string | null {
  if (type === 'Board') return 'onMove'
  // An AgentPicker's value is three props (cli, model, effort), so it is not a
  // one-prop value control, but its choices are counted the same way.
  if (type === 'AgentPicker') return 'onChange'
  // A Dialog's `open` is its value and its close is the change, with no argument.
  if (type === 'Dialog' || type === 'Drawer') return 'onClose'
  // A Menu's `open`, when the panel holds it, changes through `onOpenChange`.
  if (type === 'Menu') return 'onOpenChange'
  return componentValueControl(type)?.change ?? null
}

/** What is wrong with a component's props as a whole, or null: see `ComponentCheck`. */
export function componentProblem(type: ComponentName, props: Readonly<Record<string, unknown>>): string | null {
  const entry: Entry = COMPONENT_CATALOG[type]
  return entry.check ? entry.check(props) : null
}
