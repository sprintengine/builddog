// Opening one of your own panels from the worker (`studio.openPanel`), with an
// argument the panel reads when it opens: what an extension's MCP tool calls
// to show the person the thing an agent just made or found.
//
// The panel opens as a tab of a workspace's pane, in a window of the machine
// your extension runs on (never in a window on another machine, which draws
// only its own machine's extensions), and never brings that window forward or
// takes the keyboard from what the person is typing in. Name the workspace
// (an MCP tool passes its `McpConnectionMetadata.workspaceId`) and it opens in
// that workspace's pane: in the window showing it, or else in a window that
// holds it, where it is waiting when the person gets there.
//
// The argument is the panel's to read on first mount (`studio.surface.args`
// in a frame; a surface panel's worker gets it as the viewer's `args`), and a
// frame hears a later one as an `open` event. Each open hands it over once: a frame of the same tab that
// is drawn again later, and a tab restored with the workspace when BuildDog
// starts again, open with none.
//
// Pure (no Node APIs, no values imported from index) and safe in any runtime.

import { jsonValueProblem, type JsonValue } from './json-value.js'

/** The most an argument may take up, as JSON text: 8 KiB. Pass an id, and let the panel read the rest. */
export const PANEL_OPEN_ARGS_MAX_BYTES = 8 * 1024

/**
 * How often one extension may open its panels: a burst of 4, and then one
 * more every 10 seconds (6 a minute). Past it, `openPanel` is refused with
 * `rate_limited` and the error's `retryAfterMs`.
 */
export const PANEL_OPEN_RATE_LIMIT = { burst: 4, refillMs: 10_000 } as const

/** What `studio.openPanel` takes. */
export type ExtensionPanelOpenRequest = {
  /** One of your panels' ids in extension.json; your first panel when left out. */
  panel?: string
  /**
   * The workspace whose pane shows it: in an MCP tool, the calling agent's
   * (`McpConnectionMetadata.workspaceId`). Left out, the workspace the
   * person's window shows.
   */
  workspaceId?: string
  /** What the panel should show, as JSON of at most `PANEL_OPEN_ARGS_MAX_BYTES`. */
  args?: JsonValue
}

/** What `studio.openPanel` answers. */
export type ExtensionPanelOpenResult = {
  /**
   * Whether the panel is in front now: the focused window on this machine
   * shows the workspace and brought the tab to the front. It is information,
   * not a promise that the person is looking. False is not a failure. The tab may wait behind another, or
   * in a workspace that the window holds but does not show, or no window may
   * hold the workspace at all. A window on another machine never shows it.
   */
  revealed: boolean
}

/** How deeply an argument may nest its arrays and objects. */
export const PANEL_OPEN_ARGS_MAX_DEPTH = 32

/** The size of `text` in UTF-8 bytes. */
function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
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

/**
 * Null when `args` may be handed to a panel, or why not. The cheap checks
 * come first: its size as JSON text (at most `PANEL_OPEN_ARGS_MAX_BYTES`),
 * then how deeply it nests (at most `PANEL_OPEN_ARGS_MAX_DEPTH`), and only
 * then whether it is JSON through and through.
 */
export function panelOpenArgsProblem(args: unknown): string | null {
  let text: string | undefined
  try {
    text = JSON.stringify(args)
  } catch {
    return 'args is not JSON: it refers back to itself, holds a bigint, or nests too deeply'
  }
  if (text === undefined) return 'args is not JSON'
  const size = utf8Bytes(text)
  if (size > PANEL_OPEN_ARGS_MAX_BYTES)
    return `args takes ${size} bytes as JSON, and a panel is handed at most ${PANEL_OPEN_ARGS_MAX_BYTES}: pass an id and let the panel read the rest`
  if (nestsDeeperThan(args, PANEL_OPEN_ARGS_MAX_DEPTH))
    return `args nests deeper than ${PANEL_OPEN_ARGS_MAX_DEPTH} levels: pass an id and let the panel read the rest`
  return jsonValueProblem(args, 'args')
}

/**
 * `request` read for everything but its argument, which is handed back
 * unchecked, so that the host can spend from the budget before it looks
 * into the argument (`panelOpenArgsProblem`). Refused: anything but an object
 * of at most `panel` and `workspaceId` (each a non-empty string of at most 200
 * characters) and `args`. Left out, it is `{}`.
 */
export function readPanelOpenShape(
  request: unknown,
): { ok: true; request: Omit<ExtensionPanelOpenRequest, 'args'>; args: unknown } | { ok: false; message: string } {
  const refuse = (message: string) => ({ ok: false as const, message })
  if (request === undefined || request === null) return { ok: true, request: {}, args: undefined }
  if (typeof request !== 'object' || Array.isArray(request)) return refuse('it takes { panel?, workspaceId?, args? }')
  const { panel, workspaceId, args, ...rest } = request as Record<string, unknown>
  const unknown = Object.keys(rest)[0]
  if (unknown !== undefined) return refuse(`it takes no "${unknown}"`)
  for (const [field, value] of [
    ['panel', panel],
    ['workspaceId', workspaceId],
  ] as const) {
    if (value !== undefined && (typeof value !== 'string' || value.length === 0 || value.length > 200))
      return refuse(`"${field}" is a non-empty string of at most 200 characters`)
  }
  return {
    ok: true,
    request: {
      ...(typeof panel === 'string' ? { panel } : {}),
      ...(typeof workspaceId === 'string' ? { workspaceId } : {}),
    },
    args,
  }
}

/** `request` as `openPanel` reads it, its argument included, or why it is refused. */
export function readPanelOpenRequest(
  request: unknown,
): { ok: true; request: ExtensionPanelOpenRequest } | { ok: false; message: string } {
  const shape = readPanelOpenShape(request)
  if (!shape.ok) return shape
  if (shape.args === undefined) return { ok: true, request: shape.request }
  const problem = panelOpenArgsProblem(shape.args)
  if (problem) return { ok: false, message: problem }
  return { ok: true, request: { ...shape.request, args: shape.args as JsonValue } }
}

/** A budget of opens for one extension: a burst, then one more every `refillMs`. */
export type PanelOpenBudget = {
  /** Spend one open; when none is left, how long until one is. */
  take(): { ok: true } | { ok: false; retryAfterMs: number }
}

export function createPanelOpenBudget(
  now: () => number = Date.now,
  limit: { burst: number; refillMs: number } = PANEL_OPEN_RATE_LIMIT,
): PanelOpenBudget {
  let tokens = limit.burst
  let checkedAt = now()
  return {
    take() {
      const at = now()
      if (tokens >= limit.burst) {
        // A full budget earns nothing while it waits.
        checkedAt = at
      } else {
        const earned = Math.floor((at - checkedAt) / limit.refillMs)
        if (earned > 0) {
          tokens = Math.min(limit.burst, tokens + earned)
          // Keep the part of a refill already waited for, unless the budget is full.
          checkedAt = tokens === limit.burst ? at : checkedAt + earned * limit.refillMs
        }
      }
      if (tokens > 0) {
        tokens -= 1
        return { ok: true }
      }
      return { ok: false, retryAfterMs: Math.max(1, checkedAt + limit.refillMs - at) }
    },
  }
}

/** A budget of opens for each key: an extension's own, or one caller's for one extension. */
export type PanelOpenBudgets = {
  /** Spend one of `key`'s opens; when none is left, how long until one is. */
  take(key: string): { ok: true } | { ok: false; retryAfterMs: number }
}

// Budgets kept at once; past it, the one made longest ago makes way.
const PANEL_OPEN_BUDGETS_KEPT = 1024

export function createPanelOpenBudgets(now: () => number = Date.now): PanelOpenBudgets {
  const budgets = new Map<string, PanelOpenBudget>()
  return {
    take(key) {
      let budget = budgets.get(key)
      if (!budget) {
        budgets.set(key, (budget = createPanelOpenBudget(now)))
        if (budgets.size > PANEL_OPEN_BUDGETS_KEPT) budgets.delete(budgets.keys().next().value!)
      }
      return budget.take()
    },
  }
}
