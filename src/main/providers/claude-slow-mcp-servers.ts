import { createHash } from 'node:crypto'

import type { Options } from '@anthropic-ai/claude-agent-sdk'

import { compareSemver } from '../../shared/semver'

// The MCP servers that did not answer Claude Code in time. Claude Code gives a
// server about 30 seconds and answers nothing else on its control channel
// meanwhile, so one that is down held a chat's first message, and held it
// again each time the chat's child had to be started anew. A server on this
// list is connected beside the chat instead: its tools join once it answers.

/** How long a server that timed out is not waited for. */
const REMEMBER_MS = 15 * 60_000

/** The environment variable, and the first version that reads it. */
const STARTUP_WAIT_ENV = 'CLAUDE_CODE_MCP_STARTUP_WAIT_MS'
const STARTUP_WAIT_SINCE = '2.1.274'

/** The first version that takes servers in the SDK's first request, off its command line. */
const SERVERS_IN_INITIALIZE_SINCE = '2.1.326'

type McpServers = NonNullable<Options['mcpServers']>

export type SlowMcpServers = {
  has(digest: string): boolean
  timedOut(digest: string): void
  forget(digest: string): void
}

export function createSlowMcpServers(now: () => number): SlowMcpServers {
  const until = new Map<string, number>()
  const has = (digest: string): boolean => {
    const end = until.get(digest)
    if (end === undefined) return false
    if (now() < end) return true
    until.delete(digest)
    return false
  }
  return {
    has,
    // One already remembered keeps its time, so that a server that is slow
    // for good is still waited for again now and then.
    timedOut: (digest) => {
      if (!has(digest)) until.set(digest, now() + REMEMBER_MS)
    },
    forget: (digest) => void until.delete(digest),
  }
}

/**
 * What a server is remembered by: its name and how it is started, so that one
 * whose settings changed is waited for again. A digest, since the settings
 * hold its secrets. A server from the person's own Claude Code settings, which
 * this app does not read, goes by its name in the chat's folder.
 */
export function mcpServerDigest(name: string, startedWith: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify([name, startedWith]))
    .digest('hex')
}

/** Whether a failed server's own error says that it did not answer in time. */
export function mcpServerTimedOut(error: unknown): boolean {
  return typeof error === 'string' && /timed? ?out/iu.test(error)
}

/**
 * How a child is started when some of its servers are remembered as slow
 * (`isSlow`). `null` starts it as always, which is also the answer for a
 * Claude Code that cannot leave a server connecting in the background, or
 * whose version is not known.
 *
 * The slow ones move from the control channel, where setting one up holds
 * everything else, to the servers the child is started with. They go there in
 * the SDK's first request, never on the command line, since they carry their
 * secrets; and the child is told to wait for none of its servers, so the
 * caller waits for the others (`spawnQuery`).
 */
export function claudeSlowMcpStart(
  launch: { commandLine: McpServers; control: McpServers },
  isSlow: (name: string) => boolean,
  anyOtherSlow: boolean,
  version: string | null,
): {
  mcpServers: McpServers
  delivery: 'argv' | 'initialize'
  control: McpServers
  env: Record<string, string>
} | null {
  const since = (first: string): boolean => (compareSemver(version, first) ?? -1) >= 0
  if (!since(STARTUP_WAIT_SINCE)) return null
  const moved = since(SERVERS_IN_INITIALIZE_SINCE) ? Object.keys(launch.control).filter(isSlow) : []
  if (moved.length === 0 && !anyOtherSlow && !Object.keys(launch.commandLine).some(isSlow)) return null
  return {
    mcpServers: { ...launch.commandLine, ...pick(launch.control, (name) => moved.includes(name)) },
    delivery: moved.length > 0 ? 'initialize' : 'argv',
    control: pick(launch.control, (name) => !moved.includes(name)),
    env: { [STARTUP_WAIT_ENV]: '0' },
  }
}

function pick(servers: McpServers, keep: (name: string) => boolean): McpServers {
  return Object.fromEntries(Object.entries(servers).filter(([name]) => keep(name)))
}
