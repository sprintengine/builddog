// Usage-limit providers (`contributes.usageLimitsProviders`): where BuildDog
// reads how much of a plan or a budget the person has used, when the agent
// CLI cannot say. Claude Code and Codex report their own limits only on a
// subscription. A person whose agents run on a key through an organisation's
// gateway has a budget of some other kind (tokens a day, money a month) that
// only the organisation's own service knows. A provider is the extension that
// asks that service, and BuildDog draws what it answers in the same places as
// a subscription's limits: the meter beside the model picker, the Usage page,
// and `getUsageLimitsService` for other extensions. While a window is at its
// limit, what BuildDog sends to a chat by itself waits for the reset, as it
// does for a subscription's window.
//
// A provider is one method that the extension's worker serves with
// `studio.registerMethods`, named in extension.json:
//
// - `read` is handed nothing and answers the limits as they stand now, for
//   each agent runtime that the provider covers. BuildDog calls it when the
//   worker starts, after every `refreshSeconds`, and whenever the extension
//   is switched on, updated or approved again. The worker asks its service
//   in whatever way that service needs (a key kept with `getSecretsService`,
//   a sign-in of its own), which BuildDog never sees.
//
// A reading replaces whatever the agent CLI reported for that runtime, until
// the provider stops covering it. When a call fails, BuildDog keeps the last
// reading, and draws it with its age once it is old.
//
// This file holds the shapes, the limits and the validators that both sides
// read, so that an author's worker and BuildDog cannot disagree about a call.
// Pure (no Node APIs, no values imported from index).

import type { ModuleMethodAnswer, ModuleMethodRegistration } from './methods.js'

/** The agent runtimes whose limits a provider may report. */
export const USAGE_LIMITS_RUNTIMES = ['claude-code', 'codex'] as const

export type UsageLimitsRuntime = (typeof USAGE_LIMITS_RUNTIMES)[number]

/** How often BuildDog calls `read` when extension.json gives no `refreshSeconds`. */
export const USAGE_LIMITS_REFRESH_DEFAULT_SECONDS = 300

/** The shortest `refreshSeconds` that extension.json may give. */
export const USAGE_LIMITS_REFRESH_MIN_SECONDS = 60

/** The longest `refreshSeconds` that extension.json may give. */
export const USAGE_LIMITS_REFRESH_MAX_SECONDS = 3_600

/** How long `read` may take before BuildDog gives up on that call and keeps the last reading. */
export const USAGE_LIMITS_READ_TIMEOUT_MS = 30_000

/** The most windows that one runtime's reading may hold. */
export const USAGE_LIMITS_MAX_WINDOWS = 8

/** The longest label, plan or model name in a reading. */
export const USAGE_LIMITS_TEXT_MAX_CHARS = 64

/** A window's id: lower case letters, digits, `_`, `-`, `.` and `:`, starting with a letter or digit. */
export const USAGE_LIMITS_WINDOW_ID_RE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/

/**
 * One limit, such as a daily token budget or a weekly share of a plan. The
 * meter draws its label, how full it is, and when it resets. With
 * `durationMs` as well, it marks how far through the window the person is,
 * so that they can tell whether they will run out before it resets.
 */
export type UsageLimitsProviderWindow = {
  /** Stable from one reading to the next (`daily`, `monthly-budget`). */
  id: string
  /** What the person reads beside the meter, such as "Daily tokens". */
  label: string
  /** How much of it is used, from 0 to 100. Null when the service says where it stands but not how full it is. */
  usedPercent: number | null
  /** When it resets, in epoch milliseconds. Null or absent when the service does not say. */
  resetsAt?: number | null
  /** How long the window is, in milliseconds (a day is 86 400 000). */
  durationMs?: number
  /**
   * `model` for a limit on one model's use: it holds back only the chats on
   * that model. Absent for a limit on every turn of the runtime.
   */
  scope?: 'model'
  /** The model family that a `model` window meters, such as `opus`. */
  model?: string
  /**
   * Where it stands. Absent, a window at 100% or more is at its limit, and
   * what BuildDog sends by itself waits for it to reset. Say `warning` for one that is full but still lets
   * turns through (an overage the organisation pays for), and `rejected` for
   * one that refuses turns before it reads 100%.
   */
  status?: 'allowed' | 'warning' | 'rejected'
}

/** The limits of one agent runtime, as `read` answers them. */
export type UsageLimitsProviderReading = {
  runtime: UsageLimitsRuntime
  /** What the person's plan or budget is called, drawn after the runtime's name ("Claude Code · Team budget"). */
  plan?: string
  windows: UsageLimitsProviderWindow[]
}

/** What `read` answers: a reading for each runtime that it has one for now. */
export type UsageLimitsReadResult = {
  limits: UsageLimitsProviderReading[]
}

/** The contract of a `read` method, for `studio.registerMethods`. */
export type UsageLimitsReadContract = { access: 'read'; params: unknown; result: UsageLimitsReadResult }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isRuntime = (value: unknown): value is UsageLimitsRuntime =>
  (USAGE_LIMITS_RUNTIMES as readonly unknown[]).includes(value)

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= USAGE_LIMITS_TEXT_MAX_CHARS

const isEpochMs = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

function windowProblem(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} must be an object.`
  if (typeof value.id !== 'string' || !USAGE_LIMITS_WINDOW_ID_RE.test(value.id))
    return `${path}.id must be lower case letters, digits, "_", "-", "." or ":", at most 64 of them.`
  if (!isText(value.label)) return `${path}.label must be text of at most ${USAGE_LIMITS_TEXT_MAX_CHARS} characters.`
  if (
    value.usedPercent !== null &&
    (typeof value.usedPercent !== 'number' || !Number.isFinite(value.usedPercent) || value.usedPercent < 0)
  )
    return `${path}.usedPercent must be a number from 0 (it may pass 100), or null.`
  if (value.resetsAt !== undefined && value.resetsAt !== null && !isEpochMs(value.resetsAt))
    return `${path}.resetsAt must be a time in epoch milliseconds, or null.`
  if (value.durationMs !== undefined && !isEpochMs(value.durationMs))
    return `${path}.durationMs must be a length in milliseconds.`
  if (value.scope !== undefined && value.scope !== 'model') return `${path}.scope must be "model" when it is given.`
  if (value.model !== undefined && !isText(value.model))
    return `${path}.model must be text of at most ${USAGE_LIMITS_TEXT_MAX_CHARS} characters.`
  if (
    value.status !== undefined &&
    value.status !== 'allowed' &&
    value.status !== 'warning' &&
    value.status !== 'rejected'
  )
    return `${path}.status must be "allowed", "warning" or "rejected".`
  return null
}

/**
 * Why a `read` answer is not one that BuildDog takes, or null when it is.
 * `runtimes` are the ones that extension.json says the provider covers: a
 * reading for another runtime is refused.
 */
export function usageLimitsReadResultProblem(
  value: unknown,
  runtimes: readonly UsageLimitsRuntime[] = USAGE_LIMITS_RUNTIMES,
): string | null {
  if (!isRecord(value) || !Array.isArray(value.limits)) return 'must be an object with "limits", a list.'
  const seen = new Set<string>()
  for (const [index, reading] of value.limits.entries()) {
    const path = `limits[${index}]`
    if (!isRecord(reading)) return `${path} must be an object.`
    if (!isRuntime(reading.runtime)) return `${path}.runtime must be "claude-code" or "codex".`
    if (!runtimes.includes(reading.runtime))
      return `${path}.runtime is "${reading.runtime}", which extension.json does not list in "runtimes".`
    if (seen.has(reading.runtime)) return `${path}.runtime "${reading.runtime}" has a reading already.`
    seen.add(reading.runtime)
    if (reading.plan !== undefined && !isText(reading.plan))
      return `${path}.plan must be text of at most ${USAGE_LIMITS_TEXT_MAX_CHARS} characters.`
    if (!Array.isArray(reading.windows) || reading.windows.length > USAGE_LIMITS_MAX_WINDOWS)
      return `${path}.windows must be a list of at most ${USAGE_LIMITS_MAX_WINDOWS} windows.`
    const ids = new Set<string>()
    for (const [windowIndex, window] of reading.windows.entries()) {
      const problem = windowProblem(window, `${path}.windows[${windowIndex}]`)
      if (problem) return problem
      const id = (window as { id: string }).id
      if (ids.has(id)) return `${path}.windows[${windowIndex}].id "${id}" is used twice.`
      ids.add(id)
    }
  }
  return null
}

/** The handler of a usage-limit provider: a plain function that answers the reading, or throws with a sentence. */
export type UsageLimitsProviderHandlers = {
  read(): UsageLimitsReadResult | Promise<UsageLimitsReadResult>
}

/** The code that a handler's thrown error is answered with. */
export const USAGE_LIMITS_PROVIDER_FAILED = 'usage_limits_failed'

/**
 * The method registration for a usage-limit provider, for
 * `studio.registerMethods`: it answers what the handler returns, or the
 * handler's error as a refusal with its message. The name is the one that
 * extension.json gives the provider's `read`, `readUsageLimits` unless you
 * say otherwise.
 *
 *   studio.registerMethods(usageLimitsProviderMethods({ read: async () => ({ limits: [await askBudget()] }) }))
 */
export function usageLimitsProviderMethods(
  handlers: UsageLimitsProviderHandlers,
  names: { read?: string } = {},
): Record<string, ModuleMethodRegistration> {
  return {
    [names.read ?? 'readUsageLimits']: {
      access: 'read',
      params: () => ({ ok: true, params: {} }),
      handler: (): Promise<ModuleMethodAnswer<UsageLimitsReadContract>> =>
        Promise.resolve()
          .then(() => handlers.read())
          .then(
            (result) => ({ ok: true as const, result }),
            (error: unknown) => ({
              ok: false as const,
              code: USAGE_LIMITS_PROVIDER_FAILED,
              message: error instanceof Error && error.message ? error.message : String(error),
            }),
          ),
    },
  }
}
