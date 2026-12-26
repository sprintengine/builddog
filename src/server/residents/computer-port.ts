import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { ResidentComputer, ResidentComputerCheck } from '../../../packages/studio-protocol/src/public'

/**
 * The container that the long-lived agents share, as the desktop's server uses
 * it. The desktop's shell makes, starts and stops it, since it holds Docker,
 * and this is the server's end of that (docs/design/long-lived-agents.md).
 */
export type ResidentsComputerPort = {
  state(): ResidentComputer
  onChanged(listener: (computer: ResidentComputer) => void): () => void
  /**
   * Make it, update it or start it, whichever it needs, and answer once the
   * server in it does. Calls made at once share one wake. The refusal is in
   * words that the person reads.
   */
  wake(): Promise<{ ok: true; environmentId: string } | { ok: false; message: string }>
  /** Whether it could be made or started now. Nothing is. */
  check(): Promise<ResidentComputerCheck>
  /** Close its browser and stop it. Nothing is deleted. */
  stop(): Promise<void>
  /** Delete the container with its home and its logins. */
  delete(): Promise<{ ok: true } | { ok: false; message: string }>
  /** The owner's connection to the server in it, or null while it is not running. */
  client(): StudioClient | null
}
