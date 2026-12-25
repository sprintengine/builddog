import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  formatEnvironmentRoute,
  isEnvironmentId,
  parseEnvironmentRoute,
  type EnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'
import { isRecord } from '../../shared/records'

// The id each route last answered as, as the desktop's environment registry
// keeps it in the data folder (`main/environments/environment-registry.ts`).
// The workspace registry reads it to place a new chat's view at its address.

/** Where the environment registry keeps the id each route last answered as. */
const ENVIRONMENTS_FILENAME = 'environments.json'

/** A data folder's JSON file, or null when it is missing, unreadable or torn. */
export function readDataJson(dataDir: string, name: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dataDir, name), 'utf8'))
  } catch {
    return null
  }
}

/** Every route that has answered, with what it answered as; none when `environments.json` does not read. */
export function readAnsweredRoutes(dataDir: string): Array<[EnvironmentRoute, unknown]> {
  const parsed = readDataJson(dataDir, ENVIRONMENTS_FILENAME)
  return Object.entries(isRecord(parsed) && isRecord(parsed.routes) ? parsed.routes : {}).flatMap(([key, id]) => {
    const route = parseEnvironmentRoute(key)
    return route ? [[route, id]] : []
  })
}

/** The ids `environments.json` says each route answered as. A route it holds none for waits; an id is never guessed. */
export function readRouteEnvironmentIds(dataDir: string): Map<string, string> {
  const ids = new Map<string, string>()
  for (const [route, id] of readAnsweredRoutes(dataDir))
    if (isEnvironmentId(id)) ids.set(formatEnvironmentRoute(route), id)
  return ids
}
