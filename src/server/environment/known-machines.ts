import { formatEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import { isRecord } from '../../shared/records'
import { readAnsweredRoutes, readDataJson } from './route-environment-ids'

// The machines this desktop knows, as routes, read from its data folder: the
// SSH machines the person saved (`ssh-environments.json`, main's) and the WSL
// distributions that have answered (`environments.json`, main's environment
// registry). Read, never written: main owns both files.

const SAVED_SSH_FILENAME = 'ssh-environments.json'

/** Every saved SSH machine's route, and every WSL distribution's that has answered; none from a file that does not read. */
export function knownMachineRoutes(dataDir: string): string[] {
  const routes = new Set<string>()
  const saved = readDataJson(dataDir, SAVED_SSH_FILENAME)
  const environments = isRecord(saved) && Array.isArray(saved.environments) ? saved.environments : []
  for (const machine of environments)
    if (isRecord(machine) && typeof machine.id === 'string' && machine.id)
      routes.add(formatEnvironmentRoute({ kind: 'ssh', machine: machine.id }))
  for (const [route] of readAnsweredRoutes(dataDir)) if (route.kind === 'wsl') routes.add(formatEnvironmentRoute(route))
  return [...routes]
}
