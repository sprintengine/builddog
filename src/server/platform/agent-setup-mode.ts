import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { isAgentSetupMode, type AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { writeFileAtomicSync } from './atomic-file'

// Which setup the agents that this machine's BuildDog starts read: BuildDog's
// own folder for each runtime, or the person's global folders, which their
// terminal uses too (`AgentSetupMode`). It is a setting of the machine, kept
// in BuildDog's data folder beside the sync record, and changed through
// `agentSync.setSetup`.
//
// Two processes read it: the server, which starts the agents and keeps the
// setting, and the desktop's main process, which writes BuildDog's hooks and
// skills into the agents' folders. Each says once where the data folder is
// (`setAgentSetupFolder`), and the server tells main when the person chooses
// again. A process that never says uses BuildDog's own setup, which is the
// default. A server that a desktop owns keeps the setting too, and its desktop
// tells it the desktop's choice with the person's other settings
// (shared/person-settings.ts).
//
// Each chat keeps the setup that it started in, on its agent record
// (`AgentState.agentSetup`), and resumes in it. `chatAgentSetup` answers for
// a chat, through the resolver that the server's core installs.

/** The file in the data folder. */
export const AGENT_SETUP_FILE = 'agent-setup.json'

/** The setup that a machine uses until the person chooses. */
export const DEFAULT_AGENT_SETUP: AgentSetupMode = 'builddog'

let dataDir: string | null = null
let held: AgentSetupMode | null = null
const noted = new Set<(setup: AgentSetupMode) => void>()

/** The setup recorded in `folder`, or the default when there is none or it cannot be read. */
export function readAgentSetupFile(folder: string): AgentSetupMode {
  try {
    const value = JSON.parse(readFileSync(join(folder, AGENT_SETUP_FILE), 'utf8')) as { setup?: unknown }
    return isAgentSetupMode(value?.setup) ? value.setup : DEFAULT_AGENT_SETUP
  } catch {
    return DEFAULT_AGENT_SETUP
  }
}

/** Record `setup` in `folder`, replacing the file whole. */
export function writeAgentSetupFile(folder: string, setup: AgentSetupMode): void {
  mkdirSync(folder, { recursive: true })
  writeFileAtomicSync(join(folder, AGENT_SETUP_FILE), `${JSON.stringify({ version: 1, setup }, null, 2)}\n`)
}

/** Read this machine's setup from `folder` from now on: the data folder of this process's BuildDog. */
export function setAgentSetupFolder(folder: string | null): void {
  dataDir = folder
  held = null
}

/** The setup that this machine uses now, for an agent that is not a chat's or a chat that has none yet. */
export function machineAgentSetup(): AgentSetupMode {
  if (held) return held
  held = dataDir ? readAgentSetupFile(dataDir) : DEFAULT_AGENT_SETUP
  return held
}

/**
 * Change this machine's setup: recorded in the data folder when this process
 * keeps it (`write`), and held from now on. Main is told of a change and only
 * holds it.
 */
export function noteMachineAgentSetup(setup: AgentSetupMode, options: { write?: boolean } = {}): void {
  if (options.write && dataDir) writeAgentSetupFile(dataDir, setup)
  const changed = held !== setup
  held = setup
  if (changed) for (const listener of noted) listener(setup)
}

/** Hear each change of this machine's setup in this process. Returns the unsubscriber. */
export function onMachineAgentSetupNoted(listener: (setup: AgentSetupMode) => void): () => void {
  noted.add(listener)
  return () => noted.delete(listener)
}

/** A chat, by its workspace and agent ids. */
export type AgentSetupChat = { workspaceId?: string | null; agentId?: string | null }

type ChatAgentSetupResolver = (chat: { workspaceId: string; agentId: string }) => AgentSetupMode | null

let chatResolver: ChatAgentSetupResolver | null = null

/** How a chat's setup is found: its agent record's (studio-core.ts). Null takes the resolver away. */
export function setChatAgentSetupResolver(resolver: ChatAgentSetupResolver | null): void {
  chatResolver = resolver
}

/**
 * The setup that a chat's agent runs in: the one recorded on its agent
 * record, which a chat with none takes from this machine now. An agent that
 * is not a chat's, such as a model probe or a sign-in, uses this machine's.
 */
export function chatAgentSetup(chat: AgentSetupChat | null | undefined): AgentSetupMode {
  const workspaceId = chat?.workspaceId?.trim()
  const agentId = chat?.agentId?.trim()
  if (!workspaceId || !agentId || !chatResolver) return machineAgentSetup()
  return chatResolver({ workspaceId, agentId }) ?? machineAgentSetup()
}
