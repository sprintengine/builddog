// An agent that the person added themselves: a program that speaks the Agent
// Client Protocol over its input and output, which BuildDog runs in chats.
//
// Its CLI id is `acp-<slug>` and its chat provider's id is that with `-agent`
// after it. Every client can tell such an agent from its id alone, without a
// list of them: a chat on another machine, on the phone, or of an agent that
// has since been removed still knows what it ran on.

const CUSTOM_AGENT_PREFIX = 'acp-'
const PROVIDER_SUFFIX = '-agent'
const MAX_SLUG_CHARS = 40
const CUSTOM_AGENT_ID = /^acp-[a-z0-9]+(?:-[a-z0-9]+)*$/

export const CUSTOM_AGENT_LIMITS = {
  name: 60,
  command: 1_000,
  args: 64,
  arg: 4_000,
  env: 64,
  envValue: 16_000,
} as const

/**
 * Where an agent's program comes from: the person's own command, or the public
 * ACP registry, whose build BuildDog installed for it. `env` is what the
 * registry says to start it with. It is public, so it is not one of the
 * person's variables.
 */
export type CustomAgentSource =
  { kind: 'local' } | { kind: 'registry'; agentId: string; version: string; env?: Record<string, string> }

export type CustomAgent = {
  /** `acp-<slug>`, made from the first name and kept when the agent is renamed. */
  id: string
  name: string
  /** A program on the PATH, or a full path. Never a shell line. */
  command: string
  args: string[]
  /** The names of its variables. Their values are sealed where the agent runs, and never sent. */
  envNames: string[]
  source: CustomAgentSource
  /** What the agent called its version when it was last checked. */
  version?: string
}

/** One variable to save. Without a value, the one that is already saved under the name is kept. */
export type CustomAgentVariable = { name: string; value?: string }

export type CustomAgentInput = {
  /** The agent to change; absent for a new one. */
  id?: string
  name: string
  command: string
  args: string[]
  env: CustomAgentVariable[]
}

export type CustomAgentListing = CustomAgent & {
  /** How many chats have this agent running now. */
  runningChats: number
  /** The version that the registry had when its list was last read, where it is another one than is installed. */
  update?: string
}

/** One agent of the public ACP registry. */
export type RegistryAgent = {
  id: string
  name: string
  description: string
  version: string
  /** Who publishes it, as the registry says. */
  publisher: string
  /** Its picture, at the registry's own address. */
  icon?: string
  /** Its own page. */
  page?: string
  /** False when it has nothing for this computer that can be checked, so the person installs it and adds its command. */
  installs: boolean
}

export type RegistryAgentsResult = {
  /** Null when there is no list: it could not be read, which `message` says, or the machine's policy turns it off. */
  agents: RegistryAgent[] | null
  message?: string
}

export type CustomAgentSaveResult =
  | {
      ok: true
      agent: CustomAgent
      /** False when the agent said that nobody is signed in to it; absent when it did not say. */
      signedIn?: boolean
      /** How to sign in, in the agent's own words, where it gave any. */
      signInHint?: string
    }
  | {
      ok: false
      message: string
      /** The last lines that the program printed, where it was started and did not answer. */
      output?: string
    }

/** Whether a text is an agent's id in the registry. It names a folder, so nothing else is taken. */
export function isRegistryAgentId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
}

/** Whether a text is a version of an agent in the registry. It names a folder as well. */
export function isRegistryAgentVersion(version: unknown): version is string {
  return typeof version === 'string' && /^[0-9A-Za-z](?:[0-9A-Za-z.+-]{0,60}[0-9A-Za-z])?$/.test(version)
}

/** Whether a CLI id is one of an agent that a person added. */
export function isCustomAgentCli(cli: string | null | undefined): boolean {
  return typeof cli === 'string' && CUSTOM_AGENT_ID.test(cli) && !cli.endsWith(PROVIDER_SUFFIX)
}

/** The chat provider that runs a person's own agent, or null for any other CLI. */
export function customAgentProviderId(cli: string | null | undefined): string | null {
  return isCustomAgentCli(cli) ? `${cli}${PROVIDER_SUFFIX}` : null
}

/** The CLI id behind the chat provider of a person's own agent, or null for any other provider. */
export function customAgentCli(providerId: string | null | undefined): string | null {
  if (!providerId?.endsWith(PROVIDER_SUFFIX)) return null
  const cli = providerId.slice(0, -PROVIDER_SUFFIX.length)
  return isCustomAgentCli(cli) ? cli : null
}

/**
 * The id that a new agent takes from its name, clear of the ones in `taken`.
 * The same name gives the same id, so an agent that was removed and is added
 * again picks its old chats up.
 */
export function customAgentIdFor(name: string, taken: Iterable<string> = []): string {
  const used = new Set(taken)
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_SLUG_CHARS)
    .split('-')
    .filter(Boolean)
  // A provider's id ends in `-agent`, so an agent's own id never does.
  while (words.at(-1) === 'agent') words.pop()
  const base = `${CUSTOM_AGENT_PREFIX}${words.join('-') || 'custom'}`
  let id = base
  for (let next = 2; used.has(id); next += 1) id = `${base}-${next}`
  return id
}

/** A name for an agent that is known by its id alone: `acp-my-tool` reads "My tool". */
export function customAgentNameFromId(cli: string): string {
  const words = cli.slice(CUSTOM_AGENT_PREFIX.length).replaceAll('-', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The letter on an agent's tile. */
export function customAgentLetter(name: string): string {
  return (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '?').toUpperCase()
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Whether a variable may be saved for an agent. The ones that decide which
 * code a process loads, and BuildDog's own, may not: with them, the agent that
 * runs would not be the program that the person named.
 */
export function customAgentVariableAllowed(name: string): boolean {
  return ENV_NAME.test(name) && name.length <= 200 && !/^(?:PATH|NODE_OPTIONS|(?:BUILDDOG|LD|DYLD)_.*)$/i.test(name)
}
