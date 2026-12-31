// The lines that sign an agent in from a terminal: the one that BuildDog runs
// (conversation-sign-in.ts) and the one that a chat tells the person to run
// (custom-agent-profile.ts).

import { randomUUID } from 'node:crypto'
import { powerShellSingleQuoted } from '../shared/powershell-quote'
import { customAgentVariableAllowed, type CustomAgent } from '../shared/custom-agents'
import { argvToPosixShellCommand } from './agent-launch-render'
import { ensureManagedRuntimeShims } from './managed-runtime'

/** One program and its arguments, quoted for the shell that a plain terminal opens. */
export function signInCommandLine(executablePath: string, args: string[], platform: NodeJS.Platform): string {
  // A plain terminal on Windows opens PowerShell, which runs a quoted path
  // only through the call operator.
  if (platform === 'win32')
    return [
      '&',
      powerShellSingleQuoted(executablePath),
      ...args.map((arg) => (/^[\w./:=@-]+$/.test(arg) ? arg : powerShellSingleQuoted(arg))),
    ].join(' ')
  return argvToPosixShellCommand([executablePath, ...args])
}

/** The variables that such a sign-in runs with, set for its own command alone where the shell can. */
function envPrefix(env: Record<string, string>, platform: NodeJS.Platform): string {
  const entries = Object.entries(env).filter(([name]) => customAgentVariableAllowed(name))
  if (platform === 'win32')
    return entries.map(([name, value]) => `$env:${name} = ${powerShellSingleQuoted(value)}; `).join('')
  return entries.map(([name, value]) => `${name}=${argvToPosixShellCommand([value])} `).join('')
}

/** Whether an agent was installed from npm (agent-installer.ts), so that its program is a script for Node. */
const runsOnNode = ({ source, command }: CustomAgent): boolean =>
  source.kind === 'registry' && /[\\/](?:node_modules[\\/].*|agent\.cmd)$/.test(command)

/**
 * The line that signs in to an agent that the person added: a run of the agent
 * itself, with the arguments and variables that its sign-in named and the ones
 * that the registry gives. A variable that the person saved is left out. An
 * npm agent finds BuildDog's own Node last on the PATH, as its chats do, for
 * this one command.
 */
export function customSignInCommandLine(
  agent: CustomAgent,
  signIn: { program: string; args: string[]; env: Record<string, string> },
  platform: NodeJS.Platform = process.platform,
  nodeFolder: () => string | undefined = () => ensureManagedRuntimeShims()?.shimDir,
): string {
  const registryEnv = agent.source.kind === 'registry' ? agent.source.env : {}
  const env = Object.entries({ ...registryEnv, ...signIn.env }).filter(([name]) => !agent.envNames.includes(name))
  const line =
    envPrefix(Object.fromEntries(env), platform) +
    signInCommandLine(signIn.program, [...agent.args, ...signIn.args], platform)
  const node = runsOnNode(agent) ? nodeFolder() : undefined
  if (!node) return line
  // PowerShell sets a variable for the whole terminal, so the PATH is put back.
  if (platform === 'win32')
    return `$path = $env:Path; try { $env:Path += ${powerShellSingleQuoted(`;${node}`)}; ${line} } finally { $env:Path = $path }`
  return `PATH="$PATH:"${argvToPosixShellCommand([node])} ${line}`
}

/**
 * A script that runs a sign-in's `line` with variables that must not be typed
 * into a terminal, where the screen and the shell's history would show them.
 * It removes itself first. The variables are set after the person's shell has
 * read its own files, and for this one command.
 */
export function signInScript(
  line: string,
  env: Record<string, string>,
  platform: NodeJS.Platform,
): { name: string; content: string } {
  const entries = Object.entries(env).filter(([name]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
  const id = `sign-in-${randomUUID()}`
  // not-copy-block: script lines that a shell runs, not words that a person reads.
  if (platform === 'win32')
    return {
      name: `${id}.ps1`,
      // The mark makes Windows PowerShell read the file as UTF-8.
      content: `\uFEFF${[
        'Remove-Item -LiteralPath $PSCommandPath',
        ...entries.map(([name, value]) => `$env:${name} = ${powerShellSingleQuoted(value)}`),
        line,
      ].join('\r\n')}\r\n`,
    }
  return {
    name: `${id}.sh`,
    content: `${[
      'rm -f -- "$0"',
      ...entries.map(([name, value]) => `export ${name}=${argvToPosixShellCommand([value])}`),
      line,
    ].join('\n')}\n`,
  }
}

/** The line that runs such a script from a plain terminal. */
export function signInScriptLine(path: string, platform: NodeJS.Platform): string {
  return platform === 'win32'
    ? // not-copy: a command line that the shell runs.
      `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File ${powerShellSingleQuoted(path)}`
    : argvToPosixShellCommand(['sh', path])
}
