import type { UsagePricingSource } from '../../shared/usage-report'

// What a token costs, per model, for the usage dashboard's "API estimate":
// what the same tokens would have cost at the provider's list price. A
// subscription pays nothing per token, so on a plan the figure says what the
// plan was worth, not what was billed.
//
// Two tables, and both ship with the app, so pricing never reaches the
// network. The first is a copy of the public price list that LiteLLM keeps for
// every provider, trimmed to the providers that the agent CLIs run
// (`model-prices.json`, written by scripts/refresh-model-prices.mjs). The app
// used to fetch that list from GitHub once a day, which sent a request to a
// third party from every machine, so a release carries a newer copy instead.
// The second is the short table below, which holds the Claude and OpenAI
// models that the agents run most, at the prices we checked by hand. The copy
// of the list wins where it has a model, and the short table covers a model
// that is newer than the copy.
//
// A model neither table knows is unpriced, never free: its tokens still count,
// and the dashboard says "Unpriced" rather than $0.

/**
 * USD per token. `cacheWrite` is a write to the five-minute cache and
 * `cacheWrite1h` one to the one-hour cache, which Claude charges more for.
 */
export type TokenRates = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number }

/**
 * A price, and what it becomes at a premium speed where the list names one:
 * `fast` for Claude's fast mode and OpenAI's priority tier (Codex's `fast`),
 * `ultrafast` for OpenAI's ultrafast tier.
 */
export type SpeedRates = TokenRates & { fast?: TokenRates; ultrafast?: TokenRates }

/**
 * A model's list price, with the higher price that the list charges a whole
 * request once its prompt runs past a size (`above`, largest size first, each
 * `over` in thousands of tokens).
 */
export type ModelRates = SpeedRates & { above?: Array<SpeedRates & { over: number }> }

export type UsagePricing = {
  ratesFor(model: string): ModelRates | null
  source: UsagePricingSource
  /** When a fetched price list was read (epoch ms). The app ships its prices and fetches none, so this is null. */
  fetchedAt: number | null
}

const MTOK = 1_000_000

/**
 * List prices per million tokens: input, output, and the cache read where it
 * is not a tenth of input. A cache write is 1.25x input to the five-minute
 * cache and 2x input to the one-hour cache, as Claude prices them. `fast` is
 * the premium speed's multiple of every rate,
 * where the model has one (the price list's `provider_specific_entry.fast` for
 * Claude, its `_priority` prices for OpenAI's).
 */
const BUNDLED: ReadonlyArray<
  readonly [model: string, input: number, output: number, cacheRead?: number, fast?: number]
> = [
  ['claude-fable-5-2', 8, 40, 0.2, 2],
  ['claude-mythos-5-2', 8, 40, 0.2],
  ['claude-fable-5-1', 10, 50, 0.25],
  ['claude-mythos-5-1', 10, 50, 0.25],
  ['claude-fable-5', 10, 50],
  ['claude-mythos-5', 10, 50],
  ['claude-opus-5-5', 4, 20, 0.2, 2],
  ['claude-opus-5', 5, 25, undefined, 2],
  ['claude-opus-4-8', 5, 25, undefined, 2],
  ['claude-opus-4-7', 5, 25],
  ['claude-opus-4-6', 5, 25],
  ['claude-opus-4-5', 5, 25],
  ['claude-opus-4-1', 15, 75],
  ['claude-opus-4', 15, 75],
  ['claude-sonnet-5-5', 2, 10, 0.2],
  ['claude-sonnet-5', 2, 10],
  ['claude-sonnet-4-6', 3, 15],
  ['claude-sonnet-4-5', 3, 15],
  ['claude-sonnet-4', 3, 15],
  ['claude-3-7-sonnet', 3, 15],
  ['claude-haiku-5-5', 0.1, 0.5],
  ['claude-haiku-4-5', 1, 5],
  ['claude-3-5-haiku', 0.8, 4],
  ['gpt-5', 1.25, 10, undefined, 2],
  ['gpt-5-codex', 1.25, 10],
  ['gpt-5.1', 1.25, 10, undefined, 2],
  ['gpt-5.1-codex', 1.25, 10],
  ['gpt-5-mini', 0.25, 2, undefined, 1.8],
  ['gpt-5-nano', 0.05, 0.4],
]

function bundledTable(): Map<string, ModelRates> {
  const table = new Map<string, ModelRates>()
  for (const [model, input, output, cacheRead, fast] of BUNDLED) {
    const rates: TokenRates = {
      input: input / MTOK,
      output: output / MTOK,
      cacheRead: (cacheRead ?? input / 10) / MTOK,
      cacheWrite: (input * 1.25) / MTOK,
      cacheWrite1h: (input * 2) / MTOK,
    }
    table.set(model, fast ? { ...rates, fast: scaled(rates, fast) } : rates)
  }
  return table
}

const scaled = (rates: TokenRates, by: number): TokenRates => ({
  input: rates.input * by,
  output: rates.output * by,
  cacheRead: rates.cacheRead * by,
  cacheWrite: rates.cacheWrite * by,
  cacheWrite1h: rates.cacheWrite1h * by,
})

/**
 * One price from an entry of the price list: the fields named for a prompt size
 * (`_above_272k_tokens`, or nothing for the list price) and a speed
 * (`_priority`, `_ultrafast`, or nothing for standard). Null when its input or
 * output price is missing. A missing cache price falls back to that price's
 * input, and a missing one-hour write to its five-minute write.
 */
function tierRates(entry: Record<string, unknown>, size: string, speed: string): TokenRates | null {
  const input = finite(entry[`input_cost_per_token${size}${speed}`])
  const output = finite(entry[`output_cost_per_token${size}${speed}`])
  if (input === null || output === null) return null
  const cacheWrite = finite(entry[`cache_creation_input_token_cost${size}${speed}`]) ?? input
  return {
    input,
    output,
    cacheRead: finite(entry[`cache_read_input_token_cost${size}${speed}`]) ?? input,
    cacheWrite,
    cacheWrite1h: finite(entry[`cache_creation_input_token_cost_above_1hr${size}${speed}`]) ?? cacheWrite,
  }
}

/**
 * An entry of the price list's prices for one prompt size, at each speed. A premium
 * speed is priced either outright (OpenAI's `_priority` and `_ultrafast`
 * fields) or as a multiple of the standard price (Claude's fast mode,
 * `provider_specific_entry.fast`).
 */
function speedRates(entry: Record<string, unknown>, size: string): SpeedRates | null {
  const base = tierRates(entry, size, '')
  if (!base) return null
  const multiple = finite(rec(entry.provider_specific_entry)?.fast)
  const fast = tierRates(entry, size, '_priority') ?? (multiple ? scaled(base, multiple) : null)
  const ultrafast = tierRates(entry, size, '_ultrafast')
  return { ...base, ...(fast ? { fast } : {}), ...(ultrafast ? { ultrafast } : {}) }
}

const LONG_CONTEXT_FIELD = /^input_cost_per_token_above_(\d+)k_tokens$/

/**
 * Rates for a row: the long-context price when its requests' prompts ran past
 * the size the list charges more from (`over`, in thousands of tokens), and
 * within that the premium speed's when the list prices one. A long prompt at a
 * premium speed that the list prices only for a short prompt takes the
 * long-context price raised by what the speed adds to the list price, so it
 * never costs less than the short prompt did. A premium speed the list does
 * not price at all is costed at the standard price, which under-reports it,
 * rather than as unpriced: the tokens were billed at least that, and the
 * model's row should not lose its cost over a tier the price list has not
 * caught up with.
 */
export function ratesForRow(
  rates: ModelRates,
  speed: 'fast' | 'ultrafast' | undefined,
  over: number | undefined,
): TokenRates {
  const size: SpeedRates = (over ? rates.above?.find((tier) => over >= tier.over) : undefined) ?? rates
  if (!speed) return size
  const premium = size[speed]
  if (premium) return premium
  const listed = rates[speed]
  return listed && rates.input > 0 ? scaled(size, listed.input / rates.input) : size
}

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

/**
 * The price list as a table. An entry missing its input or output price is left
 * out: half a price would under-report, which is worse than saying unpriced. A
 * missing cache price falls back to the input price, not to free. A price the
 * list charges past a prompt size is kept beside the list price. Keys are
 * lowercased, and a provider-qualified key (`xai/grok-4`) also answers to its
 * bare name when nothing else claims that name.
 */
export function parseLiteLlmPrices(document: unknown): Map<string, ModelRates> {
  const table = new Map<string, ModelRates>()
  const aliases = new Map<string, ModelRates | null>()
  if (!document || typeof document !== 'object') return table
  for (const [key, value] of Object.entries(document as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const entry = value as Record<string, unknown>
    const base = speedRates(entry, '')
    if (!base) continue
    const above: NonNullable<ModelRates['above']> = []
    for (const field of Object.keys(entry)) {
      const over = Number(LONG_CONTEXT_FIELD.exec(field)?.[1])
      const tier = over > 0 ? speedRates(entry, `_above_${over}k_tokens`) : null
      if (tier) above.push({ ...tier, over })
    }
    above.sort((a, b) => b.over - a.over)
    const rates: ModelRates = above.length ? { ...base, above } : base
    const name = key.toLowerCase()
    table.set(name, rates)
    const bare = name.slice(name.lastIndexOf('/') + 1)
    if (bare !== name) {
      // Two providers listing one name at different prices: the bare name is
      // ambiguous and answers to neither.
      const known = aliases.get(bare)
      aliases.set(bare, known === undefined || (known && sameRates(known, rates)) ? rates : null)
    }
  }
  for (const [bare, rates] of aliases) if (rates && !table.has(bare)) table.set(bare, rates)
  return table
}

// Two providers list one name at the same price when their list prices agree
// at each speed. Only one of them listing a long-context price does not make
// the name ambiguous: the first listed is kept, as it was before those prices
// were read. Both were built by the same code from the same fields, so their
// members are in the same order.
const sameRates = (a: ModelRates, b: ModelRates): boolean =>
  a === b || JSON.stringify({ ...a, above: undefined }) === JSON.stringify({ ...b, above: undefined })

const rec = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/** Names that are an alias or a placeholder, never one billed model. */
const UNPRICEABLE = new Set(['<synthetic>', 'synthetic', 'default', 'unknown', 'opus', 'sonnet', 'haiku', 'fable'])

/**
 * The names to look a model up under, most specific first: as written, without
 * a context-window suffix (`claude-opus-4-6[1m]`), without a release date
 * (`claude-haiku-4-5-20251001`), and without a provider in front.
 */
export function modelLookupKeys(model: string): string[] {
  const keys: string[] = []
  const add = (key: string): void => {
    if (key && !keys.includes(key)) keys.push(key)
  }
  let name = model.trim().toLowerCase()
  add(name)
  name = name.replace(/\[[^\]]*\]$/, '')
  add(name)
  const bare = name.slice(name.lastIndexOf('/') + 1)
  add(bare)
  add(bare.replace(/-\d{8}$/, ''))
  add(bare.replace(/@\d{8}$/, ''))
  return keys
}

export function createPricing(
  list: Map<string, ModelRates> | null,
  meta: { source: UsagePricingSource; fetchedAt: number | null },
): UsagePricing {
  const bundled = bundledTable()
  const cache = new Map<string, ModelRates | null>()
  return {
    ...meta,
    ratesFor(model) {
      const known = cache.get(model)
      if (known !== undefined) return known
      let rates: ModelRates | null = null
      if (!UNPRICEABLE.has(model.trim().toLowerCase())) {
        for (const key of modelLookupKeys(model)) {
          rates = list?.get(key) ?? bundled.get(key) ?? null
          if (rates) break
        }
      }
      cache.set(model, rates)
      return rates
    },
  }
}

/**
 * The prices that ship with the app. The copy of the price list is read the
 * first time that a report asks for a price, not when the server starts,
 * because it is a few hundred kilobytes of JSON that most runs never need.
 */
export function createPricingStore() {
  let pricing: Promise<UsagePricing> | null = null
  const load = (): Promise<UsagePricing> =>
    (pricing ??= import('./model-prices.json').then((shipped) =>
      createPricing(parseLiteLlmPrices(shipped.default.prices), { source: 'bundled', fetchedAt: null }),
    ))
  return {
    /** The prices at hand. Nothing is fetched, so nothing is ever still refreshing. */
    async peek(): Promise<{ pricing: UsagePricing; refreshing: boolean }> {
      return { pricing: await load(), refreshing: false }
    },
    /** The prices to use now. */
    get: load,
  }
}

export type PricingStore = ReturnType<typeof createPricingStore>
