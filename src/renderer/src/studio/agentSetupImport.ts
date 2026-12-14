import {
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_ENVIRONMENT_READINESS_CAPABILITY,
  type AgentSetupImportOffer,
  type AgentSetupMode,
} from '../../../../packages/studio-protocol/src/public'
import { environmentCommandId } from './environmentStudio'
import { windowStudioClient } from './windowStudioClient'

// What first-run setup and Settings ▸ Agents ask this window's own machine
// about its agents' setup: the one-time import of the person's existing setup
// (`agentSync.importOffer`, `agentSync.import`), the choice of setup
// (`agentSync.setup`, `agentSync.setSetup`), and which agents are signed in
// in the setup that is chosen (`environment.readiness`).

/** The import that the machine offers, or null when it does not serve one. */
export async function readAgentSetupImportOffer(): Promise<AgentSetupImportOffer | null> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_AGENT_SETUP_IMPORT_CAPABILITY)) return null
  return client.request('agentSync.importOffer', {})
}

/** Import the runtimes named, and answer the offer for good. None named says no. */
export async function answerAgentSetupImport(runtimes: readonly string[]): Promise<string[]> {
  const client = await windowStudioClient()
  const done = await client.request('agentSync.import', { commandId: environmentCommandId(), runtimes: [...runtimes] })
  return done.imported
}

/** The setup that the machine's agents use. BuildDog's own on a machine that cannot say. */
export async function readWindowAgentSetup(): Promise<AgentSetupMode> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_AGENT_SYNC_SETUP_CAPABILITY)) return 'builddog'
  return (await client.request('agentSync.setup', {})).setup
}

/** Choose the setup that the machine's agents use. Choosing the one in use changes nothing. */
export async function chooseWindowAgentSetup(setup: AgentSetupMode): Promise<void> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_AGENT_SYNC_SETUP_CAPABILITY)) return
  await client.request('agentSync.setSetup', { commandId: environmentCommandId(), setup })
}

/**
 * Whether each agent CLI holds a sign-in in the setup that the machine uses,
 * by CLI. Null is an agent whose sign-in cannot be read there, such as one
 * that is kept in the macOS keychain. Empty when the machine cannot say.
 */
export async function readWindowAgentSignIns(): Promise<Record<string, boolean | null>> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_ENVIRONMENT_READINESS_CAPABILITY)) return {}
  const readiness = await client.request('environment.readiness', {})
  return Object.fromEntries(readiness.clis.map((cli) => [cli.id, cli.signedIn]))
}
