#!/usr/bin/env node
// Writes the model price list that the app ships: src/main/usage/model-prices.json.
//
//   node scripts/refresh-model-prices.mjs            fetch the public list and write the file
//   node scripts/refresh-model-prices.mjs <file>     write the file from a copy already on disk
//
// The usage dashboard prices tokens at each provider's list price. It used to
// fetch the whole public list from GitHub once a day, which sent a request to
// a third party from every machine. The app now ships a copy, and a release
// carries a newer one when someone runs this script. The list is kept to the
// providers whose models the agent CLIs run, and to the fields that the
// dashboard reads (`parseLiteLlmPrices` in src/main/usage/usage-pricing.ts),
// so the file stays small.
//
// The list is published under the MIT licence. Its notice ships in
// resources/third-party-notices.txt (the DATA entry in
// scripts/third-party-notices.mjs).

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src', 'main', 'usage', 'model-prices.json')
const SOURCE = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'

// The providers whose models the agent CLIs run, as the list names them.
const PROVIDERS = new Set([
  'anthropic',
  'openai',
  'chatgpt',
  'xai',
  'gemini',
  'vertex_ai-anthropic_models',
  'vertex_ai-language-models',
  'bedrock',
  'bedrock_converse',
  'zai',
  'moonshot',
  'deepseek',
  'mistral',
])

// The fields that the dashboard reads. Every other field is left out.
const PRICE_FIELD =
  /^(input_cost_per_token|output_cost_per_token|cache_read_input_token_cost|cache_creation_input_token_cost)/u

/** Whether an entry is a model that an agent CLI could run and report tokens for. */
function wanted(key, entry) {
  if (!PROVIDERS.has(entry.litellm_provider)) return false
  if (entry.mode && entry.mode !== 'chat' && entry.mode !== 'responses') return false
  // Bedrock lists every vendor's models, and only Claude is run through it by an agent CLI.
  if (String(entry.litellm_provider).startsWith('bedrock') && !/claude|anthropic/u.test(key)) return false
  return true
}

function trim(document) {
  const prices = {}
  for (const [key, value] of Object.entries(document)) {
    if (!value || typeof value !== 'object' || !wanted(key, value)) continue
    const entry = {}
    for (const [field, price] of Object.entries(value)) {
      if (PRICE_FIELD.test(field) && typeof price === 'number' && Number.isFinite(price)) entry[field] = price
    }
    const fast = value.provider_specific_entry?.fast
    if (typeof fast === 'number' && Number.isFinite(fast)) entry.provider_specific_entry = { fast }
    if (entry.input_cost_per_token === undefined || entry.output_cost_per_token === undefined) continue
    prices[key] = entry
  }
  return prices
}

async function read() {
  const path = process.argv[2]
  if (path) return JSON.parse(readFileSync(path, 'utf8'))
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`The price list answered HTTP ${response.status}.`)
  return response.json()
}

const prices = trim(await read())
const keys = Object.keys(prices).sort()
if (keys.length === 0) throw new Error('The price list held no prices for the providers that the app prices.')
// One model per line, so that a refresh reads as a short diff in review.
const lines = keys.map((key) => `    ${JSON.stringify(key)}: ${JSON.stringify(prices[key])}`)
const text = [
  '{',
  `  "source": ${JSON.stringify(SOURCE)},`,
  `  "takenAt": ${JSON.stringify(new Date().toISOString().slice(0, 10))},`,
  '  "prices": {',
  lines.join(',\n'),
  '  }',
  '}',
  '',
].join('\n')
writeFileSync(OUT, text)
console.log(`Wrote the prices of ${keys.length} models to ${OUT.slice(ROOT.length + 1)}.`)
