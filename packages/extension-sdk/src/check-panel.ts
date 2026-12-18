// `builddog-extension check`'s child for the surface panels: for each
// scenario (`<panel id>.check.ts` beside the worker, else once against an
// empty Studio) it activates the worker afresh and opens the panel in the
// testing kit's headless viewer, on BuildDog's own reader. Prints one JSON
// line: what each scenario drew and what went wrong. It runs the extension's
// code on this machine, outside Studio: only on code you trust.
//
//   node check-panel.js <extension-dir> <extension.json path> <panels JSON>
//
// `panels` is `[{ point, id, entry }]`, the entry being the worker, relative to the folder.

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { installJsxHooks } from './source-jsx-hooks.js'
import { installTypeScriptHooks, placeInFolder } from './source-hooks.js'
import { ownSdkPackages } from './own-sdk.js'
import type { FakeExtensionManifest } from './testing.js'
import { runSurfaceScenario, type PanelScenarioResult, type SurfaceCheckScenario } from './testing-surfaces.js'

const [root = '', manifestPath = '', panelsJson = '[]'] = process.argv.slice(2)

type PanelInput = { point: 'panels' | 'doors'; id: string; entry: string }

export type PanelCheckScenario = { name: string } & PanelScenarioResult

export type PanelCheck = {
  /** Whether it is a surface panel or a surface door. */
  point: 'panels' | 'doors'
  id: string
  entry: string
  /** The scenarios file, when the panel has one. */
  scenarios?: string
  /** Why the panel or its scenarios could not load; then `results` is empty. */
  problem?: string
  results: PanelCheckScenario[]
}

export type PanelCheckAnswer = { panels: PanelCheck[]; logs: string[] }

const SCENARIO_EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs']

function finish(answer: PanelCheckAnswer): void {
  // Exit once the line is written: a pipe takes stdout asynchronously, and
  // exiting at once would cut an answer longer than the pipe's buffer.
  process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0))
}

/** `file:line:column message`, at the first frame in the extension's own files. */
function described(error: unknown): string {
  const place = placeInFolder(error, root)
  const message = error instanceof Error ? error.message : String(error)
  return place && !message.startsWith(place) ? `${place} ${message}` : message
}

/** The worker's `activate`, loaded afresh when `fresh`: a surface panel's scenarios each start from a new worker. */
function loadActivate(manifest: FakeExtensionManifest & { main?: string }, fresh = false): (host: unknown) => unknown {
  const path = resolve(root, manifest.main!)
  const require = createRequire(path)
  if (fresh)
    for (const key of Object.keys(require.cache))
      if (key.startsWith(resolve(root)) && !key.includes('/node_modules/')) delete require.cache[key]
  const entry = require(path) as Record<string, unknown>
  const activate =
    typeof entry.activate === 'function'
      ? entry.activate
      : typeof entry.default === 'function'
        ? entry.default
        : (entry.default as { activate?: unknown } | undefined)?.activate
  if (typeof activate !== 'function') throw new Error(`${manifest.main} must export activate(studio).`)
  return activate as (host: unknown) => unknown
}

/** A scenarios file's default export, checked: an object of at least one scenario. */
async function loadScenarios<T>(file: string, helper: string): Promise<Record<string, T>> {
  const loaded = (await import(pathToFileURL(resolve(root, file)).href)) as { default?: unknown }
  if (typeof loaded.default !== 'object' || loaded.default === null || Array.isArray(loaded.default))
    throw new Error(`${file} must export its scenarios as its default export: export default ${helper}({ … }).`)
  const scenarios = loaded.default as Record<string, T>
  // An empty set would pass without drawing anything.
  if (Object.keys(scenarios).length === 0)
    throw new Error(`${file} defines no scenarios: give ${helper}({ … }) at least one, or delete the file.`)
  return scenarios
}

/** The scenarios file of a stem (`src/panel` for `src/panel.check.ts`), if there is one. */
function scenariosFile(stem: string): string | undefined {
  return SCENARIO_EXTENSIONS.map((extension) => `${stem}.check${extension}`).find((each) =>
    existsSync(join(root, each)),
  )
}

/** A surface panel, once per scenario, each on a worker activated afresh. */
async function checkSurfacePanel(
  manifest: FakeExtensionManifest & { main?: string },
  check: PanelCheck,
): Promise<void> {
  const folder = dirname(manifest.main!)
  const file = scenariosFile(`${folder === '.' ? '' : `${folder}/`}${check.id}`)
  let scenarios: Record<string, SurfaceCheckScenario> = { default: {} }
  if (file) {
    check.scenarios = file
    try {
      scenarios = await loadScenarios<SurfaceCheckScenario>(file, 'defineSurfaceCheck')
    } catch (error) {
      check.problem = described(error)
      return
    }
  }
  for (const [name, scenario] of Object.entries(scenarios)) {
    try {
      const activate = loadActivate(manifest, true)
      const result = await runSurfaceScenario(activate, check.id, scenario ?? {}, { manifest, moduleRoot: root })
      check.results.push({ name, ...result })
    } catch (error) {
      check.results.push({
        name,
        errors: [{ message: described(error) }],
        warnings: [],
        refusals: [],
        summary: [],
        tree: null,
      })
    }
  }
}

async function run(): Promise<void> {
  const logs: string[] = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    console[level] = (...args: unknown[]) => {
      if (logs.length < 200)
        logs.push(
          args
            .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
            .join(' ')
            .slice(0, 2000),
        )
    }
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as FakeExtensionManifest & { main?: string }
  const panels = JSON.parse(panelsJson) as PanelInput[]
  installTypeScriptHooks(root, { fallbackPackages: ownSdkPackages() })
  installJsxHooks(root)

  const answer: PanelCheckAnswer = { panels: [], logs }
  for (const panel of panels) {
    const check: PanelCheck = { point: panel.point, id: panel.id, entry: panel.entry, results: [] }
    answer.panels.push(check)
    if (manifest.main) await checkSurfacePanel(manifest, check)
    else check.problem = 'a surface panel needs the worker (main) that defines it.'
  }
  finish(answer)
}

void run()
