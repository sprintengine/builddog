import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  formatEnvironmentRoute,
  isEnvironmentId,
  parseEnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'

// The id each route last answered as, as the desktop's environment registry
// keeps it in the data folder (`main/environments/environment-registry.ts`).
// The workspace registry reads it to place a new chat's view at its address.

/** Where the environment registry keeps the id each route last answered as. */
const ENVIRONMENTS_FILENAME = 'environments.json'

/** The ids `environments.json` says each route answered as; none when it does not read. */
export function readRouteEnvironmentIds(dataDir: string): Map<string, string> {
  const ids = new Map<string, string>()
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(join(dataDir, ENVIRONMENTS_FILENAME), 'utf8'))
  } catch {
    // Missing, unreadable or torn: every route waits; an id is never guessed.
    return ids
  }
  const routes = isObject(parsed) && isObject(parsed.routes) ? parsed.routes : {}
  for (const [key, id] of Object.entries(routes)) {
    const route = parseEnvironmentRoute(key)
    if (route && isEnvironmentId(id)) ids.set(formatEnvironmentRoute(route), id)
  }
  return ids
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
