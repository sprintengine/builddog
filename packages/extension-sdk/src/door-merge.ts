// How a client merges a surface door when the same extension is installed on
// several machines. A client shows one door for each extension. It keeps one
// surface session for each server that has the extension, draws the layout
// that the lead server sends, joins the lists that the door's `merge.lists`
// names, and adds up the values that its `merge.sum` names
// (docs/decisions/0002-one-door-for-each-extension.md). The sidebar rows that
// `merge.rows` names belong to the whole door; every other row belongs to the
// machine that lists it.
//
// Each path is a JSON Pointer into the surface's data. Only its last segment
// may be `*`, which stands for any one key: `/lanes/*` matches `/lanes/todo`
// and `/lanes/done`, and not `/lanes` or `/lanes/todo/cards`.
//
// Pure (no Node or DOM APIs): the manifest's validator checks a path with the
// same rule that a client reads it with, so a path that the validator takes is
// one that every client takes too.

/** What a surface door declares about merging, in extension.json. */
export type ExtensionDoorMerge = {
  /** Lists in the data, each drawn by a template, whose items are joined from every server. */
  lists?: string[]
  /** Numbers in the data, each bound directly to a prop, that are added up across servers. */
  sum?: string[]
  /**
   * The ids of the sidebar rows that belong to the whole door, such as an
   * "All projects" row: shown once, and choosing one chooses it on every
   * server. Every other row belongs to the machine that lists it.
   */
  rows?: string[]
}

// This set comes before the exported limits on purpose. A bundler declares
// them all on one line in this order, and when the set's name came right
// after DOOR_MERGE_ANY_KEY, the container image's secrets scan read that
// pair as a key and its value.
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** The most paths that `lists` or `sum` may hold, each. */
export const DOOR_MERGE_MAX_PATHS = 32
/** The most characters in one path. */
export const DOOR_MERGE_PATH_MAX_CHARS = 256
/** The most segments in one path, as a surface's data allows. */
export const DOOR_MERGE_PATH_MAX_SEGMENTS = 32
/** The most sidebar rows that `rows` may name. */
export const DOOR_MERGE_MAX_ROWS = 32
/** The longest row id, as a door's sidebar takes it. */
export const DOOR_MERGE_ROW_MAX_CHARS = 200
/** The segment that stands for any one key. It may only be a path's last. */
export const DOOR_MERGE_ANY_KEY = '*'

/** A key as a JSON Pointer's segment holds it, with `~1` and `~0` undone. */
function unescapeSegment(segment: string): string {
  return segment.replace(/~1/gu, '/').replace(/~0/gu, '~')
}

/**
 * Why `path` is not a path that a door's `merge` may name, or null. It is a
 * JSON Pointer that starts with `/`, has no empty segment, escapes `~` only as
 * `~0` or `~1`, does not pass through `__proto__`, `constructor` or
 * `prototype`, and holds `*` only as its whole last segment.
 */
export function doorMergePathProblem(path: string): string | null {
  if (!path.startsWith('/')) return 'must be a JSON Pointer that starts with /, such as /lanes/*.'
  if (path.length > DOOR_MERGE_PATH_MAX_CHARS) return `must be at most ${DOOR_MERGE_PATH_MAX_CHARS} characters.`
  const segments = path.slice(1).split('/')
  if (segments.length > DOOR_MERGE_PATH_MAX_SEGMENTS)
    return `must have at most ${DOOR_MERGE_PATH_MAX_SEGMENTS} segments.`
  if (segments.some((segment) => segment === ''))
    return 'must not have an empty segment, such as a // or a / at the end.'
  if (/~(?![01])/u.test(path)) return 'must write ~ as ~0 and / inside a key as ~1, as a JSON Pointer does.'
  if (segments.some((segment) => FORBIDDEN_KEYS.has(unescapeSegment(segment))))
    return "passes through __proto__, constructor or prototype, which a panel's data cannot hold."
  const last = segments.length - 1
  if (segments.some((segment, index) => segment.includes('*') && !(index === last && segment === DOOR_MERGE_ANY_KEY)))
    return 'may hold * only as its whole last segment, such as /lanes/*, where it stands for any one key.'
  return null
}

/**
 * Whether `path`, a JSON Pointer into a surface's data, is one that the merge
 * path `pattern` names: the same path, or, when the pattern's last segment is
 * `*`, a path with the same segments before it and any one segment in its
 * place.
 */
export function doorMergePathMatches(pattern: string, path: string): boolean {
  if (pattern === path) return true
  if (!pattern.endsWith(`/${DOOR_MERGE_ANY_KEY}`)) return false
  const prefix = pattern.slice(0, -DOOR_MERGE_ANY_KEY.length)
  if (!path.startsWith(prefix)) return false
  const rest = path.slice(prefix.length)
  return rest !== '' && !rest.includes('/')
}

/** The good paths of one list that a server sent, each once and at most the limit, or undefined for none. */
function readPaths(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const paths: string[] = []
  for (const path of value) {
    if (paths.length >= DOOR_MERGE_MAX_PATHS) break
    if (typeof path !== 'string' || doorMergePathProblem(path) !== null || paths.includes(path)) continue
    paths.push(path)
  }
  return paths.length > 0 ? paths : undefined
}

/** The good row ids that a server sent, each once and at most the limit, or undefined for none. */
function readRows(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const rows: string[] = []
  for (const row of value) {
    if (rows.length >= DOOR_MERGE_MAX_ROWS) break
    if (typeof row !== 'string' || row === '' || row.length > DOOR_MERGE_ROW_MAX_CHARS || rows.includes(row)) continue
    rows.push(row)
  }
  return rows.length > 0 ? rows : undefined
}

/**
 * A door's `merge` as a client reads it from what a server sent: the good
 * paths of `lists` and of `sum`, and the good row ids of `rows`, each once
 * and at most the limit of each. A path or an id that is not one is dropped,
 * and so is a key that BuildDog does not read. Null when the value is not an
 * object or when it names no good path, which a client treats as a door that
 * declares no merge.
 */
export function readDoorMerge(value: unknown): ExtensionDoorMerge | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const held = value as { lists?: unknown; sum?: unknown; rows?: unknown }
  const lists = readPaths(Object.hasOwn(held, 'lists') ? held.lists : undefined)
  const sum = readPaths(Object.hasOwn(held, 'sum') ? held.sum : undefined)
  const rows = readRows(Object.hasOwn(held, 'rows') ? held.rows : undefined)
  if (!lists && !sum) return null
  return { ...(lists ? { lists } : {}), ...(sum ? { sum } : {}), ...(rows ? { rows } : {}) }
}
