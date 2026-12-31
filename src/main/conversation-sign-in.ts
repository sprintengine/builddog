import { homedir } from 'node:os'
import type { ConversationCliRuntimeOverrides, ConversationProviderSignInResult } from '../shared/conversation-runtime'
import { cliForConversationProvider, conversationSignIn } from '../shared/conversation-harness'
import { isWslHostId, type ExecutionHostId } from '../shared/execution-host'
import { detectCli } from './cli-runtime-install'
import { copy } from '../shared/copy'
import { errorMessage } from '../shared/errors'
import { isCustomAgentCli } from '../shared/custom-agents'
import { customAgentStore } from '../server/custom-agents/custom-agent-store'
import { customAgentSignIn } from './providers/custom-agent-profile'
import { agentConfigDir, localAgentConfigContext } from '../server/platform/agent-config-dirs'
import { agentPolicyRefusal, withPolicyAgentEnv } from './agent-policy'
import { codexEnvFileRefusal } from './codex-cap'
import { privateLaunchFile, privateSettingsFile, settingsFileName, withPinnedVariables } from './claude-pinned-settings'
import { customSignInCommandLine, signInCommandLine, signInScript, signInScriptLine } from './sign-in-command-line'

/**
 * The line a plain Studio terminal runs to sign a chat's CLI back in. It names
 * the executable the conversation provider resolves, not whatever `claude` the
 * shell finds first: on Windows a chat on This PC runs the native claude.exe,
 * whose login is not the one inside WSL, and a chat on a WSL machine runs the
 * `claude` in that distribution, whose login (a personal one, or the one an
 * organization manages) lives under its Linux home.
 */
export async function resolveConversationSignIn(
  input: { providerId: string; cliRuntimes?: ConversationCliRuntimeOverrides },
  deps: {
    detect?: typeof detectCli
    platform?: NodeJS.Platform
    home?: () => string
    /** Where BuildDog's own Node is, for an agent that needs it. */
    nodeFolder?: () => string | undefined
    /** A WSL machine's home as this PC opens it; the host registry's answer by default. */
    wslHome?: (hostId: ExecutionHostId) => Promise<string | null>
    /** Writes a private file for a launch in a distribution, and answers its Linux path. */
    wslFile?: (hostId: ExecutionHostId, name: string, content: string) => Promise<string>
  } = {},
): Promise<ConversationProviderSignInResult> {
  const cli = cliForConversationProvider(input.providerId)
  // An agent that the person added names its own sign-in: a run of itself, with arguments of its own.
  const agent = cli && isCustomAgentCli(cli) ? customAgentStore().get(cli) : null
  const terminal = agent && customAgentSignIn(agent.id)?.terminal
  const signIn = agent && terminal ? { name: agent.name, args: terminal.args } : conversationSignIn(cli)
  if (!cli || !signIn) return { ok: false, message: copy.main.conversationSignIn.thisProviderHasNoSign }
  // The sign-in is a start of the agent's CLI, so the managed policy holds for it as for any other.
  const refused =
    agentPolicyRefusal(cli) ??
    (cli === 'codex' && !isWslHostId(input.cliRuntimes?.[cli]?.hostId)
      ? codexEnvFileRefusal(agentConfigDir('codex', localAgentConfigContext()))
      : null)
  if (refused) return { ok: false, message: refused }
  const pinned = withPolicyAgentEnv(cli, {})
  const isPinned = Object.keys(pinned).length > 0
  // Claude Code lets the person's settings replace its environment (claude-pinned-settings.ts).
  const settings = cli === 'claude-code' ? withPinnedVariables(cli) : null
  const document = settings && JSON.stringify(settings)
  const args = [...signIn.args]
  const override = input.cliRuntimes?.[cli]
  const detection = await (deps.detect ?? detectCli)(cli, override)
  if (!detection.installed || !detection.resolvedPath) {
    return {
      ok: false,
      message: copy.main.conversationSignIn.cLIIsNotInstalledInstall(signIn.name),
    }
  }
  // A chat on a WSL machine signs in there: a terminal on that machine, in
  // its home, running the CLI the chat runs.
  if (isWslHostId(override?.hostId)) {
    const hostId = override.hostId
    const home = await (deps.wslHome ?? defaultWslHome)(hostId)
    if (!home) return { ok: false, message: copy.main.conversationSignIn.couldNotReachToSignIn(hostId) }
    let commandLine = signInCommandLine(detection.resolvedPath, args, 'linux')
    if (isPinned) {
      const write = deps.wslFile ?? defaultWslFile
      try {
        if (document) {
          const file = await write(hostId, settingsFileName(document), document)
          commandLine = signInCommandLine(detection.resolvedPath, ['--settings', file, ...args], 'linux')
        }
        const script = signInScript(commandLine, pinned, 'linux')
        commandLine = signInScriptLine(await write(hostId, script.name, script.content), 'linux')
      } catch (error) {
        return { ok: false, message: errorMessage(error) }
      }
    }
    return {
      ok: true,
      commandLine,
      cwd: home,
      platform: 'linux',
      hostId,
    }
  }
  const platform = deps.platform ?? process.platform
  let commandLine =
    agent && terminal
      ? customSignInCommandLine(agent, { ...terminal, program: detection.resolvedPath }, platform, deps.nodeFolder)
      : signInCommandLine(
          detection.resolvedPath,
          [...(document ? ['--settings', privateSettingsFile(document)] : []), ...args],
          platform,
        )
  if (isPinned) {
    const script = signInScript(commandLine, pinned, platform)
    commandLine = signInScriptLine(privateLaunchFile(script.name, script.content), platform)
  }
  return {
    ok: true,
    commandLine,
    // Signing in does not depend on the folder; home is a folder every host
    // opens this machine's own shell in, where a workspace on a WSL path would
    // open the distribution's shell instead.
    cwd: (deps.home ?? homedir)(),
    platform,
  }
}

async function defaultWslHome(hostId: ExecutionHostId): Promise<string | null> {
  const { hostRegistry } = await import('./hosts/host-registry')
  const home = await hostRegistry().get(hostId).homeDir()
  return home?.native ?? null
}

async function defaultWslFile(hostId: ExecutionHostId, name: string, content: string): Promise<string> {
  const { hostRegistry } = await import('./hosts/host-registry')
  const host = hostRegistry().get(hostId)
  await host.prepare()
  const target = host.launchTarget()
  if (target.kind !== 'wsl' || !target.sessionDir || !host.writeLaunchFiles)
    throw new Error(copy.main.conversationSignIn.couldNotReachToSignIn(hostId))
  const path = `${target.sessionDir}/${name}`
  await host.writeLaunchFiles([{ path, content }])
  return path
}
