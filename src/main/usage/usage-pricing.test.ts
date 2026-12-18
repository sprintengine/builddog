import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createPricing, createPricingStore, modelLookupKeys, parseLiteLlmPrices, ratesForRow } from './usage-pricing'

const MTOK = 1_000_000
const near = (actual: number | undefined, expected: number): void =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-15, `${actual} ≈ ${expected}`)

test('the live list keeps whole prices only, and a missing cache price is the input price', () => {
  const table = parseLiteLlmPrices({
    sample_spec: { input_cost_per_token: 'n/a' },
    'gpt-x': { input_cost_per_token: 1e-6, output_cost_per_token: 8e-6, cache_read_input_token_cost: 1e-7 },
    'half-priced': { input_cost_per_token: 1e-6 },
    'xai/grok-9': { input_cost_per_token: 3e-6, output_cost_per_token: 15e-6 },
    'vendor-a/shared': { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 },
    'vendor-b/shared': { input_cost_per_token: 5e-6, output_cost_per_token: 9e-6 },
  })
  assert.deepEqual(table.get('gpt-x'), {
    input: 1e-6,
    output: 8e-6,
    cacheRead: 1e-7,
    cacheWrite: 1e-6,
    cacheWrite1h: 1e-6,
  })
  assert.equal(table.has('half-priced'), false)
  assert.equal(table.has('sample_spec'), false)
  // A provider's model answers to its bare name too…
  assert.equal(table.get('grok-9')?.input, 3e-6)
  // …unless two providers price that name differently.
  assert.equal(table.has('shared'), false)
})

test('a model is looked up without its window suffix, release date or provider', () => {
  assert.deepEqual(modelLookupKeys('Claude-Opus-4-6[1m]'), ['claude-opus-4-6[1m]', 'claude-opus-4-6'])
  assert.ok(modelLookupKeys('claude-haiku-4-5-20251001').includes('claude-haiku-4-5'))
  assert.ok(modelLookupKeys('anthropic/claude-sonnet-4-5').includes('claude-sonnet-4-5'))
})

test('the live list wins; the bundled table covers what it lacks; aliases and placeholders are unpriced', () => {
  const live = new Map([['claude-opus-5-5', { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, cacheWrite1h: 1 }]])
  const pricing = createPricing(live, { source: 'live', fetchedAt: 1 })
  assert.equal(pricing.ratesFor('claude-opus-5-5')?.input, 1)
  const haiku = pricing.ratesFor('claude-haiku-4-5-20251001')
  near(haiku?.input, 1 / MTOK)
  near(haiku?.cacheRead, 0.1 / MTOK)
  near(haiku?.cacheWrite, 1.25 / MTOK)
  // Opus 5.5's cache read is its own price, not a tenth of input.
  near(createPricing(null, { source: 'bundled', fetchedAt: null }).ratesFor('claude-opus-5-5')?.cacheRead, 0.2 / MTOK)
  for (const model of ['<synthetic>', 'default', 'opus', 'mimo-v2.6-flash-free']) {
    assert.equal(pricing.ratesFor(model), null, model)
  }
})

test('the store prices from the list that ships with the app, and never fetches', async () => {
  const realFetch = globalThis.fetch
  let fetches = 0
  globalThis.fetch = (async () => {
    fetches += 1
    throw new Error('no network in this test')
  }) as typeof fetch
  try {
    const store = createPricingStore()
    const { pricing, refreshing } = await store.peek()
    assert.equal(refreshing, false)
    assert.equal(pricing.source, 'bundled')
    assert.equal(pricing.fetchedAt, null)
    assert.ok(pricing.ratesFor('claude-sonnet-4-5'))
    assert.ok(pricing.ratesFor('gpt-5'))
    assert.equal(await store.get(), pricing, 'the list is read once')
    assert.equal(fetches, 0)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('the live list keeps premium speeds: priced outright, or as a multiple of the list price', () => {
  const table = parseLiteLlmPrices({
    'gpt-tiered': {
      input_cost_per_token: 2e-6,
      output_cost_per_token: 10e-6,
      cache_read_input_token_cost: 2e-7,
      input_cost_per_token_priority: 4e-6,
      output_cost_per_token_priority: 20e-6,
      cache_read_input_token_cost_priority: 4e-7,
      input_cost_per_token_ultrafast: 12e-6,
      output_cost_per_token_ultrafast: 60e-6,
    },
    'claude-fast': {
      input_cost_per_token: 4e-6,
      output_cost_per_token: 20e-6,
      cache_read_input_token_cost: 2e-7,
      cache_creation_input_token_cost: 5e-6,
      provider_specific_entry: { us: 1.1, fast: 2 },
    },
    // Half a priority price is no price for that tier.
    'gpt-half-tier': { input_cost_per_token: 5e-8, output_cost_per_token: 4e-7, input_cost_per_token_priority: 2.5e-6 },
  })
  assert.deepEqual(table.get('gpt-tiered')?.fast, {
    input: 4e-6,
    output: 20e-6,
    cacheRead: 4e-7,
    cacheWrite: 4e-6,
    cacheWrite1h: 4e-6,
  })
  assert.deepEqual(table.get('gpt-tiered')?.ultrafast, {
    input: 12e-6,
    output: 60e-6,
    cacheRead: 12e-6,
    cacheWrite: 12e-6,
    cacheWrite1h: 12e-6,
  })
  assert.deepEqual(table.get('claude-fast')?.fast, {
    input: 8e-6,
    output: 40e-6,
    cacheRead: 4e-7,
    cacheWrite: 10e-6,
    cacheWrite1h: 10e-6,
  })
  assert.equal(table.get('claude-fast')?.ultrafast, undefined)
  assert.equal(table.get('gpt-half-tier')?.fast, undefined)
  assert.equal(table.get('gpt-half-tier')?.input, 5e-8)
})

test('the bundled table prices fast mode for the models that have it', () => {
  const pricing = createPricing(null, { source: 'bundled', fetchedAt: null })
  near(pricing.ratesFor('claude-opus-5-5')?.fast?.output, 40 / MTOK)
  near(pricing.ratesFor('gpt-5')?.fast?.input, 2.5 / MTOK)
  assert.equal(pricing.ratesFor('claude-sonnet-4-5')?.fast, undefined)
})

test('the live list keeps the one-hour cache write and the price past a prompt size, at each speed', () => {
  const table = parseLiteLlmPrices({
    'claude-hour': {
      input_cost_per_token: 5e-6,
      output_cost_per_token: 25e-6,
      cache_read_input_token_cost: 5e-7,
      cache_creation_input_token_cost: 6.25e-6,
      cache_creation_input_token_cost_above_1hr: 10e-6,
    },
    'gpt-long': {
      input_cost_per_token: 2e-6,
      output_cost_per_token: 10e-6,
      cache_read_input_token_cost: 1e-7,
      input_cost_per_token_above_272k_tokens: 4e-6,
      output_cost_per_token_above_272k_tokens: 15e-6,
      cache_read_input_token_cost_above_272k_tokens: 2e-7,
      input_cost_per_token_priority: 4e-6,
      output_cost_per_token_priority: 20e-6,
      input_cost_per_token_above_272k_tokens_priority: 8e-6,
      output_cost_per_token_above_272k_tokens_priority: 30e-6,
    },
  })
  const claude = table.get('claude-hour')!
  assert.equal(claude.cacheWrite, 6.25e-6)
  assert.equal(claude.cacheWrite1h, 10e-6)
  assert.equal(claude.above, undefined)
  const gpt = table.get('gpt-long')!
  assert.equal(gpt.above?.length, 1)
  assert.equal(ratesForRow(gpt, undefined, 0).input, 2e-6)
  assert.equal(ratesForRow(gpt, undefined, 200).input, 2e-6, 'a prompt short of the size pays the list price')
  assert.equal(ratesForRow(gpt, undefined, 272).input, 4e-6)
  assert.equal(ratesForRow(gpt, undefined, 272).cacheRead, 2e-7)
  assert.equal(ratesForRow(gpt, undefined, 512).output, 15e-6, 'and so does every larger prompt')
  assert.equal(ratesForRow(gpt, 'fast', 272).input, 8e-6)
  assert.equal(ratesForRow(gpt, 'fast', 0).input, 4e-6)
  assert.equal(
    ratesForRow(gpt, 'ultrafast', 272).input,
    4e-6,
    'a speed the list does not price pays the standard price',
  )
})

test('a long prompt at a speed priced only for a short one is raised by what the speed adds', () => {
  const table = parseLiteLlmPrices({
    'gpt-half-long': {
      input_cost_per_token: 5e-6,
      output_cost_per_token: 30e-6,
      input_cost_per_token_above_272k_tokens: 10e-6,
      output_cost_per_token_above_272k_tokens: 45e-6,
      input_cost_per_token_priority: 12.5e-6,
      output_cost_per_token_priority: 75e-6,
    },
    // One provider lists a long-context price for the name and the other does not: it is still one price.
    'vendor-a/shared-long': {
      input_cost_per_token: 1e-6,
      output_cost_per_token: 2e-6,
      input_cost_per_token_above_200k_tokens: 2e-6,
      output_cost_per_token_above_200k_tokens: 3e-6,
    },
    'vendor-b/shared-long': { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6 },
  })
  const fast = ratesForRow(table.get('gpt-half-long')!, 'fast', 272)
  assert.ok(Math.abs(fast.input - 25e-6) < 1e-12)
  assert.ok(Math.abs(fast.output - 112.5e-6) < 1e-12)
  assert.equal(table.get('shared-long')?.input, 1e-6)
})
