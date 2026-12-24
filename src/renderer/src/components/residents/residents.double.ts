import type {
  ComputerView,
  HomeMachineState,
  Resident,
  ResidentsSnapshot,
} from '../../../../../packages/studio-protocol/src/public'
import type { EnvironmentEntry } from '../../../../shared/environments'

// One desktop with its agents, as a test's double of the protocol serves them.

export const LOOK = { colour: 'gold', ears: 'floppy', head: 'round', eyes: 'round', snout: 'droopy' }

export function residentOf(patch: Partial<Resident> = {}): Resident {
  return {
    id: 'r-1',
    name: 'Biscuit',
    look: LOOK,
    painting: 'field',
    createdAt: 1,
    state: 'idle',
    needs: null,
    lastLine: 'I saved three new invoices.',
    lastAt: 1,
    unread: false,
    chat: { environmentId: 'env-agents', workspaceId: 'w-1', agentId: 'a-1' },
    ...patch,
  }
}

export function snapshotOf(patch: Partial<ResidentsSnapshot> = {}): ResidentsSnapshot {
  return {
    availability: 'on',
    residents: [residentOf()],
    routines: [],
    computer: { state: 'running', steps: [], problem: null },
    ...patch,
  }
}

export function viewOf(patch: Partial<ComputerView> = {}): ComputerView {
  return {
    available: true,
    open: true,
    url: 'https://example.com/sign-in',
    title: 'Sign in',
    control: 'agent',
    help: null,
    ...patch,
  }
}

function entryOf(id: string, name: string, route: EnvironmentEntry['routes'][number]): EnvironmentEntry {
  return {
    environmentId: id,
    displayName: name,
    routes: [route],
    machine: { id, name } as never,
    descriptor: null,
    connection: { state: 'up', detail: null, lastReachedAt: null },
    compatibility: 'compatible',
  }
}

/** This desktop, the server in its agents' container, and a paired desktop. */
export const OWN = entryOf('env-local', 'This Mac', { kind: 'local' })
export const CONTAINER = entryOf('env-agents', 'agents', { kind: 'ssh', machine: 'agents' })
export const PAIRED = entryOf('env-mini', 'mac-mini', { kind: 'tailnet', connection: 'mini' })

/** What this desktop says of the home machine: which one it is, or null while none is chosen. */
export function homeAt(entry: EnvironmentEntry | null): HomeMachineState {
  return {
    home: entry && {
      environmentId: entry.environmentId!,
      name: entry.displayName,
      chosenAt: 1,
      here: entry.environmentId === OWN.environmentId,
    },
    takesPart: true,
    upToDate: true,
    waiting: [],
    lastSyncedAt: null,
    candidates: [],
  }
}
