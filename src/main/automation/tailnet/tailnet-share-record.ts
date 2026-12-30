import { join } from 'node:path'

import {
  createIntegrationLedger,
  INTEGRATION_LEDGER_FILE,
  type IntegrationLedger,
  type IntegrationLedgerEntry,
} from '../../integrations/ledger'
import { removeIntegrations } from '../../integrations/remove-integrations'
import { readServedPortsOrNull, unshareServePort, type TailscaleServeDeps } from './tailscale-serve'

// The dev servers that this server shared on the tailnet, on disk.
//
// A share is made with `tailscale serve --bg`, so it outlives the app, and
// Tailscale does not say who made it. This list is how BuildDog knows its own
// shares from the ones that a person or another app made.
//
// It has the ledger's format and a file of its own. The desktop's
// `integration-ledger.json` belongs to the shell, which is another process,
// and two processes that rewrite one file lose each other's entries. Earlier
// builds shared from the shell and listed the shares in that file, so it is
// read here too, and never written.

const TAILNET_SHARES_FILE = 'tailnet-shares.json'
const SHARES: ReadonlySet<IntegrationLedgerEntry['kind']> = new Set<IntegrationLedgerEntry['kind']>(['tailnet-share'])

const open = new Map<string, IntegrationLedger>()

/** The list in `dataDir`. Everyone in this process gets the same one, so that their writes wait for each other. */
export function tailnetShareRecord(dataDir: string): IntegrationLedger {
  const path = join(dataDir, TAILNET_SHARES_FILE)
  const record = open.get(path) ?? createIntegrationLedger({ path })
  open.set(path, record)
  return record
}

/**
 * Take every share that BuildDog listed back off the tailnet: what a start
 * does when the managed policy has switched remote control off. A port that
 * points somewhere else by now is left alone. A share that could not be
 * withdrawn is logged and stays listed, so that the next start tries it again.
 */
export async function withdrawRecordedShares(input: {
  dataDir: string
  deps?: TailscaleServeDeps
  log?: (message: string) => void
}): Promise<void> {
  const shell = createIntegrationLedger({ path: join(input.dataDir, INTEGRATION_LEDGER_FILE) })
  const readOnly: IntegrationLedger = { ...shell, forget: async () => undefined }
  for (const ledger of [tailnetShareRecord(input.dataDir), readOnly]) {
    const report = await removeIntegrations(
      {
        ledger,
        scan: false,
        readServedPorts: () => readServedPortsOrNull(input.deps),
        unsharePort: (servePort) => unshareServePort({ servePort }, input.deps),
      },
      { kinds: SHARES, hostId: 'local' },
    )
    for (const outcome of report.outcomes)
      if (outcome.status === 'failed')
        input.log?.(
          `a shared dev server (${outcome.path}) was not withdrawn, and the next start tries again: ${outcome.reason ?? ''}`,
        )
  }
}
