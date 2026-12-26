// How a chat runs an agent that the person added (custom-agents.ts): the ACP
// provider that runs every other agent, driven by what the person saved.
//
// The profile is read afresh at each use, so an edit is what the next process
// is started with, and a process that runs now is left as it is.

import { delimiter } from 'node:path'

import { conversationPermissionPresetRefusals } from '../../shared/conversation-harness'
import { copy } from '../../shared/copy'
import {
  customAgentNameFromId,
  customAgentProviderId,
  type CustomAgent,
  type CustomAgentSource,
} from '../../shared/custom-agents'
import { customAgentStore } from '../../server/custom-agents/custom-agent-store'
import { ensureManagedRuntimeShims } from '../managed-runtime'
import { customSignInCommandLine } from '../sign-in-command-line'
import { acpEnvironment, type AcpProfile } from './acp-conversation-provider'
import type { CleanText } from './acp-failures'

/** One way to sign in that an agent's handshake named. */
export type OfferedSignIn = {
  id: string
  name: string
  description?: string | null
  type?: string
  args?: string[]
  env?: Record<string, string>
}

type SignIn = { hint: string; terminal: { args: string[]; env: Record<string, string> } | null }

// What each agent last said about signing in, for a sign-in that is asked for
// after the process that said it has gone.
const signIns = new Map<string, SignIn>()

/**
 * Reads how to sign in off a handshake. A method that is a run of the agent
 * itself in a terminal comes first, since BuildDog can open that for the
 * person. An agent with saved variables is not opened there: a terminal's
 * command line would have to spell their values out. Any other method is told
 * in the agent's own words. `clean` takes the values out of what the agent
 * said, and leaves the command that the person typed, which would not run with
 * a part of it hidden.
 */
export function readOfferedSignIn(
  agent: CustomAgent,
  methods: readonly OfferedSignIn[],
  clean: CleanText,
  platform?: NodeJS.Platform,
  nodeFolder?: () => string | undefined,
): SignIn | null {
  const words = (method: OfferedSignIn) => clean(method.description?.trim() || method.name.trim())
  const terminal = methods.find((method) => method.type === 'terminal')
  if (terminal) {
    const { args = [], env = {} } = terminal
    const cleanEnv = Object.fromEntries(Object.entries(env).map(([name, value]) => [name, clean(value)]))
    const command = customSignInCommandLine(
      agent,
      { program: agent.command, args: args.map(clean), env: cleanEnv },
      platform,
      nodeFolder,
    )
    return {
      hint: copy.server.customAgents.signInWithCommand(words(terminal), command),
      terminal: agent.envNames.length === 0 ? { args, env } : null,
    }
  }
  const said = methods.map(words).filter(Boolean)
  return said.length > 0 ? { hint: copy.server.customAgents.signInInItsWords(said), terminal: null } : null
}

/** The sign-in that an agent named when it last started here, or null when it named none. */
export function customAgentSignIn(cli: string): SignIn | null {
  return signIns.get(cli) ?? null
}

/** Forgets what is kept for an agent that was changed or removed. */
export function forgetCustomAgentSignIn(cli: string): void {
  signIns.delete(cli)
}

/** The ACP profile of one agent, by its id. `draft` stands in for the saved one while it is being tried. */
export function customAgentProfile(cli: string, draft?: CustomAgent): AcpProfile {
  const agent = () => draft ?? customAgentStore().get(cli)
  const refusals = conversationPermissionPresetRefusals(cli)
  return {
    id: customAgentProviderId(cli)!,
    cli,
    get displayName() {
      return agent()?.name ?? customAgentNameFromId(cli)
    },
    get argv() {
      return agent()?.args ?? []
    },
    get secretEnv() {
      return agent()?.envNames ?? []
    },
    // Bypass is BuildDog's own answer to what the agent asks. There is no flag
    // to pass, since nothing says how this agent would take one.
    presets: { bypass: {} },
    unsupported: refusals,
    // A chat asked to be Manual is never started looser. One on Auto may start
    // on Own settings, and says so, since Auto is also the app's default.
    unsupportedIsFinal: {
      manual: copy.server.acpConversationProvider.chooseAnotherPermissionPreset(refusals.manual, ''),
    },
    authHint: '',
    handshakeSignIn: {
      offered(methods, clean) {
        const current = agent()
        const read = current && readOfferedSignIn(current, methods, clean)
        if (read) signIns.set(cli, read)
        else signIns.delete(cli)
      },
      failure: () => {
        const known = signIns.get(cli)
        return { hint: known?.hint ?? '', terminal: Boolean(known?.terminal) }
      },
    },
    images: false,
    planMode: false,
    bareSessionNeedsDelete: true,
  }
}

/** The environment of the agent's process: the person's own, with the variables saved for it on top. */
export async function customAgentEnvironment(cli: string): Promise<NodeJS.ProcessEnv> {
  const store = customAgentStore()
  return customAgentEnvironmentWith(store.get(cli)?.source, await store.values(cli))
}

/** The same, for an agent that is being tried and is not saved. */
export async function customAgentEnvironmentWith(
  source: CustomAgentSource | undefined,
  values: Record<string, string>,
): Promise<NodeJS.ProcessEnv> {
  const env = await acpEnvironment()
  if (source?.kind === 'registry') {
    // An npm package starts with `node`. BuildDog's own comes last on the
    // PATH, for a computer that has none.
    const node = ensureManagedRuntimeShims()?.shimDir
    const path = Object.keys(env).find((name) => name.toUpperCase() === 'PATH')
    if (node && path) env[path] = `${env[path]}${delimiter}${node}`
    Object.assign(env, source.env)
  }
  return { ...env, ...values }
}
