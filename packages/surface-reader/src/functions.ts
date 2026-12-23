// What the catalogue's functions do (packages/extension-sdk/src/components/
// surface-catalog.ts says what they take). They run in the client that draws
// the surface. `set`, `toggle` and `clear` change only this viewer's copy of
// the data model; nothing here sends anything. `openUrl`, `openChat`,
// `openFile` and `quoteInChat` only ask the client to do something, which it
// does only after a press.
//
// The functions see the data model through `FunctionScope`, so that this
// module does not depend on the A2UI reader.

/** The data model, as a function sees it from where it is called (a template's item, or the root). */
export type FunctionScope = {
  /** The absolute JSON Pointer of a path, which may be relative to the item. */
  resolvePath(path: string): string
  read(path: string): unknown
  write(path: string, value: unknown): void
  remove(path: string): void
  /** Resolves a binding or a call inside a text (formatString's `${path}`). */
  resolve(value: unknown): unknown
  /** Charges work to the budget of the view or the action that runs the function; false once it is spent. */
  spend(cost: number): boolean
}

/**
 * A file to bring to the front: its path in its workspace, and a line and a
 * column from 1. `workspaceId` names the workspace; absent, it is the
 * surface's. A door is in no workspace, so a door's open names it.
 */
export type SurfaceFileTarget = { path: string; line?: number; column?: number; workspaceId?: string }

/**
 * A chat to bring to the front: its agent's id, and the chat (`workspaceId`)
 * that holds it; absent, the surface's. `item` is the id of a place in it, as
 * the activity service names one: a step, a call, a message, a turn or a lane.
 */
export type SurfaceChatTarget = { id: string; workspaceId?: string; item?: string }

/** A passage to put in a chat's message box as a quote, for the person to add to and send. */
export type SurfaceChatQuote = { id: string; workspaceId?: string; text: string }

export type FunctionHost = {
  /** The viewer's language, for numbers, amounts, dates and plurals. */
  locale: string
  /** The time zone dates are shown in; the machine's own when absent. */
  timeZone?: string
  /** Asks the client to open an https, http or mailto address. */
  openUrl(url: string): void
  /** Asks the client to bring a chat to the front, by its agent id, in the workspace named or the surface's. */
  openChat(chat: SurfaceChatTarget): void
  /** Asks the client to bring a file to the front, in the workspace named or the surface's. */
  openFile(file: SurfaceFileTarget): void
  /** Asks the client to put a quote in a chat's message box, in the workspace named or the surface's. */
  quoteInChat(quote: SurfaceChatQuote): void
}

import { PATTERN_LIMITS, patternCost, readPattern } from './patterns.js'

type Args = Record<string, unknown>
export type SurfaceFunction = (args: Args, scope: FunctionScope) => unknown

const pass = (valid: boolean) => ({ valid })

/** A line or a column: a whole number from 1. */
const isPosition = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
/** A workspace's id as an open may name it: a text of at most 200 characters. */
const isWorkspaceId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200

/** An id of something in a chat, as an open may name it: a text of at most 256 characters. */
const isChatItem = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256

function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

function asBoolean(value: unknown): boolean {
  if (typeof value === 'object' && value !== null && 'valid' in value)
    return (value as { valid: unknown }).valid === true
  return value === true
}

function lengthOf(value: unknown): number | null {
  if (typeof value === 'string') return [...value].length
  if (Array.isArray(value)) return value.length
  return null
}

function asNumber(value: unknown): number | null {
  const number =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(number) ? number : null
}

/**
 * Whether two values are the same JSON value. Each pair of values compared is
 * charged to the budget, so a comparison of two large objects costs what
 * walking them costs; once the budget is spent the answer is false.
 */
function sameValue(a: unknown, b: unknown, scope: FunctionScope): boolean {
  if (!scope.spend(1)) return false
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((each, index) => sameValue(each, other[index], scope))
  }
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key], scope))
}

/**
 * `${path}` in a text, replaced by the value at the path; `\${` is a literal.
 * A text, a number or a boolean is put in; anything else, a nested call or a
 * whole object or list, is left empty, so that a `${/}` never writes out the
 * whole data model. Each replacement is charged to the budget.
 */
function formatString(text: string, scope: FunctionScope): string {
  return text.replace(/\\\$\{|\$\{([^}]*)\}/gu, (_match, expression: string | undefined) => {
    if (expression === undefined) return '${'
    const path = expression.trim()
    if (!/^[^()\s]+$/u.test(path) || !scope.spend(1)) return ''
    const value = scope.resolve({ '@path': path })
    if (typeof value === 'string') return scope.spend(value.length >> 6) ? value : ''
    return typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
  })
}

/** The most formatters of one kind that a reader keeps; past it, the cache starts again. */
const MAX_FORMATTERS = 64

/**
 * One formatter for each set of options, made once and reused: building an
 * `Intl` object costs far more than using one. The cache is bounded, because
 * a surface can bind the options (a currency, a number of decimals).
 */
function cachedBy<O, T>(make: (options: O) => T): (options: O) => T {
  const made = new Map<string, T>()
  return (options) => {
    const key = JSON.stringify(options)
    let formatter = made.get(key)
    if (formatter === undefined) {
      formatter = make(options)
      if (made.size >= MAX_FORMATTERS) made.clear()
      made.set(key, formatter)
    }
    return formatter
  }
}

/** The number format options that a call's `decimals` and `grouping` ask for. */
function numberOptions(args: Args, extra: Intl.NumberFormatOptions = {}): Intl.NumberFormatOptions {
  const decimals = asNumber(args.decimals)
  const digits = decimals === null ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  return { ...extra, ...digits, useGrouping: args.grouping !== false }
}

const DATE_TOKEN = /'(?:[^']|'')*'|y+|M+|d+|E+|H+|h+|m+|s+|a+|[\s\S]/gu

/** The longest date pattern, in code units, and the most tokens in one, given or bound. */
const DATE_PATTERN_LIMITS = { maxLength: 64, maxTokens: 32 } as const

/** One formatter for each set of options: a pattern's tokens share them, and so does every item. */
type DateFormatters = (options: Intl.DateTimeFormatOptions) => Intl.DateTimeFormat

function dateFormatters(host: FunctionHost): DateFormatters {
  return cachedBy(
    (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(host.locale, { ...options, ...(host.timeZone ? { timeZone: host.timeZone } : {}) }),
  )
}

function formatDate(value: unknown, pattern: string, formatters: DateFormatters, scope: FunctionScope): string {
  const date = typeof value === 'number' || typeof value === 'string' ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  if (pattern.length > DATE_PATTERN_LIMITS.maxLength) return ''
  const tokens = pattern.match(DATE_TOKEN) ?? []
  if (tokens.length > DATE_PATTERN_LIMITS.maxTokens || !scope.spend(tokens.length)) return ''
  const part = (options: Intl.DateTimeFormatOptions, type: Intl.DateTimeFormatPartTypes): string =>
    formatters(options)
      .formatToParts(date)
      .find((each) => each.type === type)?.value ?? ''
  return tokens
    .map((token) => {
      const letter = token[0]
      const width = token.length
      switch (letter) {
        case "'":
          return width === 2 ? "'" : token.slice(1, -1).replace(/''/gu, "'")
        case 'y':
          return part({ year: width === 2 ? '2-digit' : 'numeric' }, 'year')
        case 'M':
          return width >= 4
            ? part({ month: 'long' }, 'month')
            : width === 3
              ? part({ month: 'short' }, 'month')
              : part({ month: width === 2 ? '2-digit' : 'numeric' }, 'month')
        case 'd':
          return part({ day: width === 2 ? '2-digit' : 'numeric' }, 'day')
        case 'E':
          return part({ weekday: width >= 4 ? 'long' : 'short' }, 'weekday')
        case 'H':
          return part({ hour: width === 2 ? '2-digit' : 'numeric', hourCycle: 'h23' }, 'hour')
        case 'h':
          return part({ hour: width === 2 ? '2-digit' : 'numeric', hourCycle: 'h12' }, 'hour')
        case 'm':
          return part({ minute: '2-digit' }, 'minute').padStart(2, '0')
        case 's':
          return part({ second: '2-digit' }, 'second').padStart(2, '0')
        case 'a':
          return part({ hour: 'numeric', hourCycle: 'h12' }, 'dayPeriod')
        default:
          return token
      }
    })
    .join('')
}

/** The catalogue's functions, bound to one viewer's host. */
/** The patterns that a reader has compiled, each one read once; a pattern outside the subset is null. */
function compiledPatterns(): (pattern: string) => { expression: RegExp; bounds: number[] } | null {
  const compiled = new Map<string, { expression: RegExp; bounds: number[] } | null>()
  return (pattern) => {
    if (compiled.has(pattern)) return compiled.get(pattern)!
    const reading = readPattern(pattern)
    const entry = reading.ok ? { expression: new RegExp(`^(?:${pattern})$`, 'u'), bounds: reading.bounds } : null
    // A surface writes its patterns in its components, so there are few; the map is kept small all the same.
    if (compiled.size >= 256) compiled.clear()
    compiled.set(pattern, entry)
    return entry
  }
}

export function createSurfaceFunctions(host: FunctionHost): Readonly<Record<string, SurfaceFunction>> {
  const formatters = dateFormatters(host)
  const numberFormat = cachedBy((options: Intl.NumberFormatOptions) => new Intl.NumberFormat(host.locale, options))
  let pluralRules: Intl.PluralRules | null = null
  const patterns = compiledPatterns()
  return {
    set: (args, scope) => scope.write(String(args.path), args.value),
    toggle: (args, scope) => {
      const path = String(args.path)
      scope.write(path, !asBoolean(scope.read(scope.resolvePath(path))))
    },
    clear: (args, scope) => scope.remove(String(args.path)),
    required: (args) => pass(isPresent(args.value)),
    regex: (args, scope) => {
      if (typeof args.value !== 'string' || typeof args.pattern !== 'string') return pass(false)
      if (args.value.length > PATTERN_LIMITS.maxText) return pass(false)
      const compiled = patterns(args.pattern)
      if (!compiled || !scope.spend(patternCost(compiled.bounds, args.value.length))) return pass(false)
      return pass(compiled.expression.test(args.value))
    },
    length: (args) => {
      const length = lengthOf(args.value) ?? 0
      const min = asNumber(args.min)
      const max = asNumber(args.max)
      return pass((min === null || length >= min) && (max === null || length <= max))
    },
    numeric: (args) => {
      const value = asNumber(args.value)
      const min = asNumber(args.min)
      const max = asNumber(args.max)
      return pass(value !== null && (min === null || value >= min) && (max === null || value <= max))
    },
    email: (args) => pass(typeof args.value === 'string' && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(args.value)),
    and: (args) => Array.isArray(args.values) && args.values.every(asBoolean),
    or: (args) => Array.isArray(args.values) && args.values.some(asBoolean),
    not: (args) => !asBoolean(args.value),
    equals: (args, scope) => sameValue(args.a, args.b, scope),
    includes: (args, scope) => Array.isArray(args.list) && args.list.some((item) => sameValue(item, args.value, scope)),
    formatString: (args, scope) => (typeof args.value === 'string' ? formatString(args.value, scope) : ''),
    formatNumber: (args) => {
      const value = asNumber(args.value)
      return value === null ? '' : numberFormat(numberOptions(args)).format(value)
    },
    formatCurrency: (args) => {
      const value = asNumber(args.value)
      if (value === null || typeof args.currency !== 'string') return ''
      try {
        return numberFormat(numberOptions(args, { style: 'currency', currency: args.currency })).format(value)
      } catch {
        return ''
      }
    },
    formatDate: (args, scope) =>
      typeof args.format === 'string' ? formatDate(args.value, args.format, formatters, scope) : '',
    pluralize: (args) => {
      const value = asNumber(args.value)
      if (value === null) return String(args.other ?? '')
      if (value === 0 && typeof args.zero === 'string') return args.zero
      pluralRules ??= new Intl.PluralRules(host.locale)
      const category = pluralRules.select(value)
      const text = args[category]
      return typeof text === 'string' ? text : String(args.other ?? '')
    },
    openUrl: (args) => {
      if (typeof args.url === 'string' && /^(?:https?:\/\/|mailto:)/iu.test(args.url)) host.openUrl(args.url)
    },
    openChat: (args) => {
      if (typeof args.id !== 'string' || args.id.length === 0 || args.id.length > 128) return
      if (args.workspaceId !== undefined && !isWorkspaceId(args.workspaceId)) return
      const { item } = args
      if (item !== undefined && !isChatItem(item)) return
      host.openChat({
        id: args.id,
        ...(args.workspaceId === undefined ? {} : { workspaceId: args.workspaceId }),
        ...(item === undefined ? {} : { item }),
      })
    },
    openFile: (args) => {
      const { path, line, column, workspaceId } = args
      if (typeof path !== 'string' || path.length === 0 || path.length > 4096) return
      if (line !== undefined && !isPosition(line)) return
      if (column !== undefined && (!isPosition(column) || line === undefined)) return
      if (workspaceId !== undefined && !isWorkspaceId(workspaceId)) return
      host.openFile({
        ...(workspaceId === undefined ? {} : { workspaceId }),
        path,
        ...(line === undefined ? {} : { line: line as number }),
        ...(column === undefined ? {} : { column: column as number }),
      })
    },
    quoteInChat: (args) => {
      const { id, workspaceId, text } = args
      if (typeof id !== 'string' || id.length === 0 || id.length > 128) return
      if (workspaceId !== undefined && !isWorkspaceId(workspaceId)) return
      // The client bounds the text, so that the person is told when it is too long.
      if (typeof text !== 'string' || !text.trim()) return
      host.quoteInChat({ id, ...(workspaceId === undefined ? {} : { workspaceId }), text })
    },
  }
}
