// Adding, changing and removing the agents that the person added, for the
// owner's clients (`customAgents.*`). An agent is saved only once it has
// answered the protocol's handshake here, so that a mistyped command is found
// while its form is open rather than in a chat. One from the public registry is
// installed first (agent-installer.ts), and is then tried and saved as any other.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import { agentPolicyRefusal } from '../../main/agent-policy'
import { installsRefusal } from '../policy/installs-policy'
import { recordCliDetection } from '../../main/cli-availability'
import {
  detectCli,
  findProgram,
  invalidateCliExecutable,
  type CliExecutableLookup,
} from '../../main/cli-runtime-install'
import { getPluginRegistry } from '../../main/plugin-registry-instance'
import { probeAcpModels } from '../../main/providers/acp-conversation-provider'
import { acpErrorText, acpSignInRequired, withoutValues } from '../../main/providers/acp-failures'
import {
  customAgentEnvironmentWith,
  customAgentProfile,
  customAgentSignIn,
  forgetCustomAgentSignIn,
} from '../../main/providers/custom-agent-profile'
import { ansiPlainText } from '../../shared/conversation/ansi'
import { copy } from '../../shared/copy'
import {
  CUSTOM_AGENT_LIMITS,
  customAgentIdFor,
  customAgentProviderId,
  customAgentVariableAllowed,
  type CustomAgent,
  type CustomAgentInput,
  type CustomAgentListing,
  type CustomAgentSaveResult,
  type RegistryAgentsResult,
} from '../../shared/custom-agents'
import { policyAllowsCustomAgents } from '../../shared/policy/policy-limits'
import { machinePolicy } from '../policy/machine-policy'
import type { AgentInstaller } from './agent-installer'
import type { AgentRegistry } from './agent-registry'
import { customAgentStore, type CustomAgentStore } from './custom-agent-store'
import { errorMessage } from '../../shared/errors'

export type CustomAgentService = {
  list(): Promise<CustomAgentListing[]>
  save(input: CustomAgentInput): Promise<CustomAgentSaveResult>
  remove(id: string): Promise<{ removed: boolean }>
  /** The public registry's agents. */
  registry(): Promise<RegistryAgentsResult>
  /** Installs one of them, or brings an installed one to the version that the registry has now. */
  install(agentId: string, version: string): Promise<CustomAgentSaveResult>
}

export type CustomAgentServiceDeps = {
  /** What the service asks of the chats. */
  chats: {
    runningChatsOf(providerId: string): number
    customAgentChanged(providerId: string): void
    customAgentRemoved(providerId: string): Promise<void>
  }
  registry: AgentRegistry
  installer: AgentInstaller
  store?: () => CustomAgentStore
  findProgram?: (command: string) => Promise<CliExecutableLookup>
  /** How long an agent has to answer. */
  timeoutMs?: number
}

const TEST_TIMEOUT_MS = 30_000
const OUTPUT_LINES = 12
const OUTPUT_CHARS = 2_000
// How much of what a tried program printed is kept.
const PRINTED_CHARS = 20_000

const words = copy.server.customAgents
const refused = (message: string, output?: string): CustomAgentSaveResult => ({
  ok: false,
  message,
  ...(output ? { output } : {}),
})

/** What is wrong with an agent as it was typed in, or null. */
function problemWith(input: CustomAgentInput, takenNames: readonly string[]): string | null {
  const name = input.name.trim()
  const command = input.command.trim()
  if (!name) return words.nameIsNeeded
  if (name.length > CUSTOM_AGENT_LIMITS.name) return words.nameIsTooLong(CUSTOM_AGENT_LIMITS.name)
  if (takenNames.some((taken) => taken.trim().toLowerCase() === name.toLowerCase())) return words.nameIsTaken(name)
  if (!command) return words.commandIsNeeded
  if (command.length > CUSTOM_AGENT_LIMITS.command) return words.commandIsTooLong
  if (/[\\/]/.test(command) && !isAbsolute(command)) return words.commandIsNotAFullPath
  if ([command, ...input.args, ...input.env.map((entry) => entry.value ?? '')].some((text) => text.includes('\0')))
    return words.hasACharacterThatCannotBeUsed
  const names = new Set<string>()
  for (const { name: variable } of input.env) {
    if (!customAgentVariableAllowed(variable)) return words.variableIsNotAllowed(variable)
    if (names.has(variable)) return words.variableIsThereTwice(variable)
    names.add(variable)
  }
  return null
}

/** What the program printed last, without the protocol's own messages and without the values it was given. */
function lastPrinted(printed: string, values: readonly string[]): string {
  // The values go first: a line or a length that is cut could leave part of one.
  const lines = withoutValues(ansiPlainText(printed), values, printed.length >= PRINTED_CHARS)
    .split(/\r?\n/)
    .filter((line) => line.trim() && !/^\s*\{.*"jsonrpc"/.test(line))
  return lines.slice(-OUTPUT_LINES).join('\n').slice(-OUTPUT_CHARS)
}

export function createCustomAgentService(deps: CustomAgentServiceDeps): CustomAgentService {
  const store = deps.store ?? customAgentStore
  // One change at a time, so that two saves never take the same id.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(change: () => Promise<T>): Promise<T> => {
    const next = last.then(change, change)
    last = next.catch(() => undefined)
    return next
  }

  /** Starts the agent once and asks who it is. A program that gives the protocol's answer is one that chats can run. */
  async function tryAgent(agent: CustomAgent, values: Record<string, string>): Promise<CustomAgentSaveResult> {
    const { path, error } = await (deps.findProgram ?? findProgram)(agent.command)
    if (!path) return refused(error ?? words.programNotFound(agent.command))
    const secrets = Object.values(values)
    const folder = await mkdtemp(join(tmpdir(), 'acp-agent-'))
    let printed = ''
    let answered = false
    let version: string | undefined
    let signedIn: boolean | undefined
    try {
      const models = await probeAcpModels(customAgentProfile(agent.id, agent), folder, {
        detect: async () => path,
        buildEnv: () => customAgentEnvironmentWith(agent.source, values),
        timeoutMs: deps.timeoutMs ?? TEST_TIMEOUT_MS,
        onHandshake: (hello) => {
          answered = true
          version = hello.agentInfo?.version?.trim().slice(0, 100) || undefined
        },
        onOutput: (_stream, text) => {
          printed = `${printed}${text}`.slice(-PRINTED_CHARS)
        },
      })
      if (models) signedIn = true
    } catch (error) {
      // What it was asked after its handshake (its models) is no reason to turn it away.
      if (!answered) {
        const why = acpErrorText(error, (text) => withoutValues(text, secrets))
        // The protocol library's words for a program that ended.
        const said = /connection closed/i.test(why)
          ? copy.server.acpConversationProvider.exitedBeforeAnswering(agent.name)
          : why
        return refused(said, lastPrinted(printed, secrets) || undefined)
      }
      if (acpSignInRequired(error)) signedIn = false
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
    const hint = signedIn === false ? customAgentSignIn(agent.id)?.hint : undefined
    return {
      ok: true,
      agent: { ...agent, ...(version ? { version } : {}) },
      ...(signedIn === undefined ? {} : { signedIn }),
      ...(hint ? { signInHint: hint } : {}),
    }
  }

  async function save(input: CustomAgentInput): Promise<CustomAgentSaveResult> {
    const agents = store()
    const before = input.id ? agents.get(input.id) : null
    if (input.id && !before) return refused(words.agentIsGone)
    const fromRegistry = before?.source.kind === 'registry' ? before : null
    // What runs an agent of the registry is the registry's to say. Its name and its variables are the person's.
    if (fromRegistry) input = { ...input, command: fromRegistry.command, args: fromRegistry.args }
    const known = getPluginRegistry().loaded()
    const others = known.filter((plugin) => plugin.manifest.id !== input.id)
    const id = before?.id ?? customAgentIdFor(input.name, [...known.map((plugin) => plugin.manifest.id)])
    // Asked before anything is started: a policy that refuses the agent refuses its test as well.
    const problem =
      agentPolicyRefusal(id) ??
      problemWith(
        input,
        others.map((plugin) => plugin.manifest.displayName),
      )
    if (problem) return refused(problem)

    const values: Record<string, string> = {}
    if (input.env.length > 0) {
      if (!agents.sealsValues()) return refused(words.nothingToSealWith)
      let held: Record<string, string> = {}
      try {
        held = before && input.env.some((entry) => entry.value === undefined) ? await agents.values(before.id) : {}
      } catch (error) {
        return refused(errorMessage(error))
      }
      for (const { name, value = held[name] } of input.env) {
        if (value === undefined) return refused(words.variableNeedsAValue(name))
        values[name] = value
      }
    }

    return tryAndKeep(
      {
        id,
        name: input.name.trim(),
        command: input.command.trim(),
        args: input.args,
        envNames: Object.keys(values),
        source: fromRegistry?.source ?? { kind: 'local' },
      },
      values,
    )
  }

  /** Saves an agent once it has answered. One that did not leaves what was saved before as it is. */
  async function tryAndKeep(agent: CustomAgent, values: Record<string, string>): Promise<CustomAgentSaveResult> {
    const { id } = agent
    const tried = await tryAgent(agent, values)
    if (!tried.ok) {
      if (!store().get(id)) forgetCustomAgentSignIn(id)
      return tried
    }
    try {
      await store().put(tried.agent, values)
    } catch (error) {
      return refused(words.couldNotBeSaved(errorMessage(error)))
    }
    invalidateCliExecutable(id)
    recordCliDetection(undefined, await detectCli(id))
    deps.chats.customAgentChanged(customAgentProviderId(id)!)
    return tried
  }

  const runningChats = (agent: CustomAgent) => deps.chats.runningChatsOf(customAgentProviderId(agent.id)!)

  const installed = (agentId: string) =>
    store()
      .list()
      .find(({ source }) => source.kind === 'registry' && source.agentId === agentId)

  /** Deletes the installs that nothing runs any more, after the change that is under way. */
  function sweep(): void {
    void inTurn(() =>
      deps.installer.sweep(
        new Map(
          store()
            .list()
            .flatMap((agent) =>
              agent.source.kind === 'registry'
                ? [[agent.source.agentId, { version: agent.source.version, running: runningChats(agent) > 0 }]]
                : [],
            ),
        ),
      ),
    ).catch((error) => console.warn('[custom-agents] old installs could not be deleted:', error))
  }

  async function install(agentId: string, version: string): Promise<CustomAgentSaveResult> {
    const taken = () => getPluginRegistry().loaded()
    const idFor = (name: string) =>
      installed(agentId)?.id ??
      customAgentIdFor(
        name,
        taken().map((plugin) => plugin.manifest.id),
      )
    // Asked before the list is read, and once more with the id that the agent gets.
    const refusedHere =
      (policyAllowsCustomAgents(machinePolicy()) ? null : agentPolicyRefusal(customAgentIdFor(agentId))) ??
      installsRefusal()
    if (refusedHere) return refused(refusedHere)
    const entry = (await deps.registry.read())?.find((each) => each.id === agentId)
    if (!entry) return refused(words.install.notListed)
    if (entry.version !== version) return refused(words.install.anotherVersion(entry.name, entry.version))
    const { build } = entry
    const refusal = agentPolicyRefusal(idFor(entry.name))
    if (refusal) return refused(refusal)
    if (!build) return refused(words.install.byHand(entry.name))

    const staged = await deps.installer.stage(build)
    try {
      return await inTurn(async () => {
        const before = installed(agentId)
        if (before?.source.kind === 'registry' && before.source.version === version) return { ok: true, agent: before }
        // The person can rename it, so a name that is taken is no reason to stop.
        const names = new Set(taken().map((plugin) => plugin.manifest.displayName.trim().toLowerCase()))
        let name = entry.name
        for (let next = 2; names.has(name.toLowerCase()); next += 1) name = `${entry.name} ${next}`
        const values = before ? await store().values(before.id) : {}
        return tryAndKeep(
          {
            id: idFor(entry.name),
            name: before?.name ?? name,
            command: await deps.installer.place(staged, agentId, version),
            args: build.args,
            envNames: Object.keys(values),
            source: { kind: 'registry', agentId, version, env: build.env },
          },
          values,
        )
      })
    } finally {
      await deps.installer.discard(staged)
    }
  }

  return {
    list: async () => {
      sweep()
      const known = new Map((await deps.registry.known()).map((entry) => [entry.id, entry]))
      return store()
        .list()
        .map((agent) => {
          const newest = agent.source.kind === 'registry' ? known.get(agent.source.agentId) : undefined
          const update =
            newest?.build &&
            !installsRefusal() &&
            agent.source.kind === 'registry' &&
            newest.version !== agent.source.version
              ? { update: newest.version }
              : {}
          return { ...agent, runningChats: runningChats(agent), ...update }
        })
    },
    registry: async () => {
      // The list is there to install from, and the person can still add a command of their own.
      if (!policyAllowsCustomAgents(machinePolicy()) || installsRefusal()) return { agents: null }
      try {
        const entries = await deps.registry.read()
        return { agents: entries && entries.map(({ build, ...entry }) => ({ ...entry, installs: build !== null })) }
      } catch (error) {
        return { agents: null, message: errorMessage(error) }
      }
    },
    install: async (agentId, version) => {
      try {
        return await install(agentId, version)
      } catch (error) {
        return refused(errorMessage(error))
      } finally {
        sweep()
      }
    },
    save: (input) => inTurn(() => save(input)),
    remove: (id) =>
      inTurn(async () => {
        const removed = store().remove(id)
        if (removed) {
          invalidateCliExecutable(id)
          forgetCustomAgentSignIn(id)
          await deps.chats.customAgentRemoved(customAgentProviderId(id)!)
          sweep()
        }
        return { removed }
      }),
  }
}
