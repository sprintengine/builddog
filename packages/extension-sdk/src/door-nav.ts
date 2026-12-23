// A door's navigation in BuildDog's sidebar. A door whose extension.json says
// `"sidebar": true` hands its list to the window with `studio.nav.set`, and the
// window draws it in the left sidebar, where the chats are listed, while the
// door is open. Pressing a row, the "New …" row or an item of a row's
// right-click menu tells the frame (`nav.select`, `nav.create`, `nav.menu`).
//
// Pure (no Node or DOM APIs): BuildDog's windows and the SDK's fakes check a
// list with the same rules, so a list that the fake takes is one that BuildDog
// takes too.

/** One item of a row's right-click menu. */
export type ExtensionDoorNavMenuItem = {
  /** What `nav.menu` names as its `action`. */
  id: string
  label: string
  /** Drawn as a destructive action, such as Delete. */
  danger?: boolean
}

/**
 * How far along the work behind a row is: whole counts, none of them below
 * zero. The window draws them as a bar under the label, and says how many are
 * done, such as "5/9", at the end of the row.
 */
export type ExtensionDoorNavProgress = {
  done: number
  inReview?: number
  inProgress?: number
  remaining?: number
}

/** One row of a door's navigation. */
export type ExtensionDoorNavItem = {
  /** What `nav.select` and `nav.menu` name, unique in the list. */
  id: string
  label: string
  /** A second, quieter line under the label. */
  detail?: string
  /**
   * Drawn in place of `detail` while it counts anything. Keep `detail` beside
   * it for a BuildDog that does not read progress, and for a row with nothing
   * to count yet.
   */
  progress?: ExtensionDoorNavProgress
  /** Rows that share a section are drawn together, under the section's name, in the order that each section first appears. */
  section?: string
  /** The row's right-click menu. */
  menu?: ExtensionDoorNavMenuItem[]
}

/** What `studio.nav.set` takes: the whole list, which replaces the one before. */
export type ExtensionDoorNav = {
  items: ExtensionDoorNavItem[]
  /** The row that is selected; absent or null for none. */
  selected?: string | null
  /** A row at the top of the list, such as "New board", that sends `nav.create`. */
  create?: { label: string }
}

/** `studio.nav`, in a door's frame. */
export type ExtensionDoorNavApi = {
  /** Show this list in the sidebar. It replaces the list that the door set before. */
  set(nav: ExtensionDoorNav): Promise<void>
  /** Mark a row as selected, or none with null. */
  select(id: string | null): Promise<void>
}

/** A row was pressed: it is selected now. */
export type ExtensionDoorNavSelect = { id: string }
/** The `create` row was pressed. */
export type ExtensionDoorNavCreate = Record<string, never>
/** An item of a row's right-click menu was chosen. */
export type ExtensionDoorNavMenu = { id: string; action: string }

/** The events that a door's frame hears from its navigation. */
export type ExtensionDoorNavEvents = {
  'nav.select': ExtensionDoorNavSelect
  'nav.create': ExtensionDoorNavCreate
  'nav.menu': ExtensionDoorNavMenu
}

export type ExtensionDoorNavEventName = keyof ExtensionDoorNavEvents

export const EXTENSION_DOOR_NAV_EVENTS: readonly ExtensionDoorNavEventName[] = ['nav.select', 'nav.create', 'nav.menu']

export function isExtensionDoorNavEventName(value: unknown): value is ExtensionDoorNavEventName {
  return typeof value === 'string' && (EXTENSION_DOOR_NAV_EVENTS as readonly string[]).includes(value)
}

/** The most rows that a door's navigation holds. */
export const DOOR_NAV_MAX_ITEMS = 1000
/**
 * The most that one `studio.nav.set` may carry, as the window measures a
 * message: its strings' UTF-8 bytes. Other frame messages are held to 64 KiB.
 */
export const DOOR_NAV_MAX_BYTES = 256 * 1024
/** The most items in one row's menu. */
export const DOOR_NAV_MAX_MENU_ITEMS = 16
/** The longest id, of a row or of a menu item. */
export const DOOR_NAV_MAX_ID_CHARS = 200
/** The longest label, detail or section name. */
export const DOOR_NAV_MAX_TEXT_CHARS = 200

function textProblem(value: unknown, where: string, max: number, optional = false): string | null {
  if (value === undefined && optional) return null
  if (typeof value !== 'string' || value.trim().length === 0) return `${where} is a string that is not empty.`
  if (value.length > max) return `${where} is longer than ${max} characters.`
  return null
}

const PROGRESS_COUNTS = ['done', 'inReview', 'inProgress', 'remaining'] as const

function progressProblem(value: unknown, where: string): string | null {
  if (value === undefined) return null
  const counts = value as Record<string, unknown> | null
  if (counts === null || typeof counts !== 'object' || Array.isArray(counts))
    return `${where} is { done, inReview?, inProgress?, remaining? }.`
  for (const name of PROGRESS_COUNTS) {
    const count = counts[name]
    if (count === undefined && name !== 'done') continue
    if (!Number.isSafeInteger(count) || (count as number) < 0)
      return `${where}.${name} is a whole number that is not below zero.`
  }
  return null
}

/** The counts that the contract names, and no others. */
function progressOf(progress: ExtensionDoorNavProgress): ExtensionDoorNavProgress {
  const kept: ExtensionDoorNavProgress = { done: progress.done }
  for (const name of ['inReview', 'inProgress', 'remaining'] as const)
    if (progress[name] !== undefined) kept[name] = progress[name]
  return kept
}

/** How many things a row's progress counts, done or not. */
export function doorNavProgressTotal(progress: ExtensionDoorNavProgress): number {
  return PROGRESS_COUNTS.reduce((total, name) => total + (progress[name] ?? 0), 0)
}

/** Several rows' progress as one. */
export function addDoorNavProgress(all: readonly ExtensionDoorNavProgress[]): ExtensionDoorNavProgress {
  const sum = (name: (typeof PROGRESS_COUNTS)[number]) => all.reduce((total, each) => total + (each[name] ?? 0), 0)
  return { done: sum('done'), inReview: sum('inReview'), inProgress: sum('inProgress'), remaining: sum('remaining') }
}

/**
 * Why `nav` is not a door's navigation, or null when it is. `studio.nav.set`
 * is refused with this, as `invalid_params`.
 */
export function doorNavProblem(nav: unknown): string | null {
  if (nav === null || typeof nav !== 'object' || Array.isArray(nav))
    return '"nav.set" takes { items, selected?, create? }.'
  const { items, selected, create } = nav as Record<string, unknown>
  if (!Array.isArray(items)) return '"items" is an array of rows.'
  if (items.length > DOOR_NAV_MAX_ITEMS) return `"items" holds at most ${DOOR_NAV_MAX_ITEMS} rows.`
  const ids = new Set<string>()
  for (const [index, item] of items.entries()) {
    const where = `items[${index}]`
    if (item === null || typeof item !== 'object' || Array.isArray(item))
      return `${where} is a row: { id, label, detail?, progress?, section?, menu? }.`
    const row = item as Record<string, unknown>
    const problem =
      textProblem(row.id, `${where}.id`, DOOR_NAV_MAX_ID_CHARS) ??
      textProblem(row.label, `${where}.label`, DOOR_NAV_MAX_TEXT_CHARS) ??
      textProblem(row.detail, `${where}.detail`, DOOR_NAV_MAX_TEXT_CHARS, true) ??
      textProblem(row.section, `${where}.section`, DOOR_NAV_MAX_TEXT_CHARS, true) ??
      progressProblem(row.progress, `${where}.progress`)
    if (problem) return problem
    if (ids.has(row.id as string)) return `${where}.id "${row.id as string}" is used by another row.`
    ids.add(row.id as string)
    if (row.menu === undefined) continue
    if (!Array.isArray(row.menu)) return `${where}.menu is an array of { id, label, danger? }.`
    if (row.menu.length > DOOR_NAV_MAX_MENU_ITEMS)
      return `${where}.menu holds at most ${DOOR_NAV_MAX_MENU_ITEMS} items.`
    const actions = new Set<string>()
    for (const [at, entry] of row.menu.entries()) {
      const place = `${where}.menu[${at}]`
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
        return `${place} is { id, label, danger? }.`
      const action = entry as Record<string, unknown>
      const wrong =
        textProblem(action.id, `${place}.id`, DOOR_NAV_MAX_ID_CHARS) ??
        textProblem(action.label, `${place}.label`, DOOR_NAV_MAX_TEXT_CHARS)
      if (wrong) return wrong
      if (action.danger !== undefined && typeof action.danger !== 'boolean') return `${place}.danger is true or false.`
      if (actions.has(action.id as string)) return `${place}.id "${action.id as string}" is used by another item.`
      actions.add(action.id as string)
    }
  }
  if (selected !== undefined && selected !== null) {
    const problem = textProblem(selected, '"selected"', DOOR_NAV_MAX_ID_CHARS)
    if (problem) return problem
  }
  if (create !== undefined) {
    if (create === null || typeof create !== 'object' || Array.isArray(create)) return '"create" is { label }.'
    const problem = textProblem((create as Record<string, unknown>).label, '"create.label"', DOOR_NAV_MAX_TEXT_CHARS)
    if (problem) return problem
  }
  return null
}

/** Why `params` is not what `nav.select` takes (`{ id }`, a row's id or null), or null when it is. */
export function doorNavSelectProblem(params: unknown): string | null {
  const id = (params as { id?: unknown } | null | undefined)?.id
  if (id === null) return null
  return textProblem(id, '"id"', DOOR_NAV_MAX_ID_CHARS) === null
    ? null
    : '"nav.select" takes { id }: a row\'s id, or null.'
}

/** A copy of a checked list that holds only what the contract names, so nothing else a frame sent is kept. */
export function normalizeDoorNav(nav: ExtensionDoorNav): ExtensionDoorNav {
  return {
    items: nav.items.map((item) => ({
      id: item.id,
      label: item.label,
      ...(item.detail === undefined ? {} : { detail: item.detail }),
      ...(item.progress === undefined ? {} : { progress: progressOf(item.progress) }),
      ...(item.section === undefined ? {} : { section: item.section }),
      ...(item.menu === undefined
        ? {}
        : {
            menu: item.menu.map((entry) => ({
              id: entry.id,
              label: entry.label,
              ...(entry.danger === true ? { danger: true } : {}),
            })),
          }),
    })),
    selected: nav.selected ?? null,
    ...(nav.create === undefined ? {} : { create: { label: nav.create.label } }),
  }
}

// ── A surface door's navigation ─────────────────────────────────────────────
//
// A door with `"ui": "surface"` has no frame to call `studio.nav.set`. Its
// worker keeps the list in the door's shared model at `/nav`, as
// `{ items, create? }`, and each viewer's choice is its own, at
// `/view/nav/selected`. A press on a row writes that choice in the viewer at
// once, so a layout bound to it follows without waiting, and sends the action
// `nav.select` with `{ id }`. The "New …" row sends `nav.create`, and an item
// of a row's menu sends `nav.menu` with `{ id, action }`: the same names and
// the same payloads that a frame door hears.

/** Where a surface door keeps its list, in its shared model. */
export const SURFACE_DOOR_NAV_PATH = '/nav'
/** Where a viewer of a surface door keeps the row that it selected. */
export const SURFACE_DOOR_NAV_SELECTED_PATH = '/view/nav/selected'

/**
 * A surface door's list as a viewer draws it, read from the viewer's data
 * through `read`: the shared model's `/nav`, checked as `studio.nav.set`
 * checks a frame's list, and the viewer's own selection, or else the list's
 * `selected`. Null with no problem while the model holds no list; null with
 * the problem when what it holds is not one.
 */
export function readSurfaceDoorNav(read: (path: string) => unknown): {
  nav: ExtensionDoorNav | null
  problem: string | null
} {
  const held = read(SURFACE_DOOR_NAV_PATH)
  if (held === undefined) return { nav: null, problem: null }
  const problem = doorNavProblem(held)
  if (problem) return { nav: null, problem: `The door's ${SURFACE_DOOR_NAV_PATH}: ${problem}` }
  const nav = normalizeDoorNav(held as ExtensionDoorNav)
  const own = read(SURFACE_DOOR_NAV_SELECTED_PATH)
  return { nav: typeof own === 'string' ? { ...nav, selected: own } : nav, problem: null }
}
