import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { formatEnvironmentRoute, parseEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'

// The machines this desktop knows, as routes, read from its data folder: the
// SSH machines the person saved (`ssh-environments.json`, main's) and the WSL
// distributions that have answered (`environments.json`, main's environment
// registry). Read, never written: main owns both files.

const SAVED_SSH_FILENAME = 'ssh-environments.json'
const ENVIRONMENTS_FILENAME = 'environments.json'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** Every saved SSH machine's route, and every WSL distribution's that has answered; none from a file that does not read. */
export function knownMachineRoutes(dataDir: string): string[] {
  const routes = new Set<string>()
  const saved = readJson(join(dataDir, SAVED_SSH_FILENAME))
  const environments = isObject(saved) && Array.isArray(saved.environments) ? saved.environments : []
  for (const machine of environments)
    if (isObject(machine) && typeof machine.id === 'string' && machine.id)
      routes.add(formatEnvironmentRoute({ kind: 'ssh', machine: machine.id }))
  const registry = readJson(join(dataDir, ENVIRONMENTS_FILENAME))
  for (const key of Object.keys(isObject(registry) && isObject(registry.routes) ? registry.routes : {})) {
    const route = parseEnvironmentRoute(key)
    if (route?.kind === 'wsl') routes.add(formatEnvironmentRoute(route))
  }
  return [...routes]
}
