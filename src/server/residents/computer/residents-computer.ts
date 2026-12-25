import { join } from 'node:path'

import { leadAgentPath } from '../../../main/terminal-launch'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import type { McpConnectionContext, McpToolRegistration } from '../../../shared/modules/mcp-tools'
import { resolveGatewayLaunchToken } from '../../core/gateway-launch-tokens'
import type { StudioResidentComputer } from '../../rpc/studio-resident-computer'
import {
  findAgentBrowser,
  findProgram,
  installAgentBrowserCommand,
  type AgentBrowserCommand,
} from './agent-browser-command'
import { createComputerTools, forResidentsOnly } from './computer-tools'
import { createResidentChats, type ResidentChats, type ResidentChatsDeps } from './resident-chats'
import { createResidentScreens } from './resident-screens'
import { createSharedBrowser } from './shared-browser'

// What the BuildDog server in the long-lived agents' container does beyond
// any other server (docs/design/long-lived-agents.md): their chats, and the
// browser that they share. The image says that a server is that one.

/** `1` in the agents' container, and nowhere else. */
export const RESIDENTS_ENV = 'BUILDDOG_RESIDENTS'
/** `0` where the container was made without a browser, because a policy turned it off. */
export const RESIDENTS_BROWSER_ENV = 'BUILDDOG_RESIDENTS_BROWSER'
/** Chrome's own program. Without it, the first of `CHROME_NAMES` on the PATH. */
export const RESIDENTS_CHROME_ENV = 'BUILDDOG_RESIDENTS_CHROME'
const CHROME_NAMES = ['chrome', 'google-chrome', 'chromium'] as const
/** The browser's profile, which holds every login, in the home folder. */
const BROWSER_FOLDER = 'browser'

export type ResidentsComputer = StudioResidentComputer &
  Pick<ResidentChats, 'instructionFor' | 'residentOf'> & {
    tools: McpToolRegistration[]
    /** What a caller is offered of the server's tools. */
    offered(tools: McpToolRegistration[], context: McpConnectionContext | undefined): McpToolRegistration[]
    /** Whether somebody watches a screen, has control or was asked for help, so that the container stays up. */
    busy(): boolean
    dispose(): Promise<void>
  }

export function createResidentsComputer(
  deps: Omit<ResidentChatsDeps, 'browser'> & {
    env: Readonly<Record<string, string | undefined>>
    /** Whether the policy allows a browser. */
    browserAllowed: boolean
    log(message: string): void
  },
): ResidentsComputer {
  const { env, home, log } = deps
  const browser = deps.browserAllowed && env[RESIDENTS_BROWSER_ENV] !== '0'
  const words = copy.server.residentsComputer
  const chats = createResidentChats({ ...deps, browser })

  // The folder is one that a login shell puts first too (Debian's `~/.profile`), as some agents start one for each command.
  const commandFolder = join(home, '.local', 'bin')
  const path = env.PATH ?? ''
  let command: Promise<AgentBrowserCommand | null> = Promise.resolve(null)
  const screens = createResidentScreens({
    known: chats.known,
    browser: browser
      ? (events) =>
          createSharedBrowser({
            // Named even when it is missing, so that the start fails in words that say what is.
            chrome: async () => env[RESIDENTS_CHROME_ENV] || (await findProgram(CHROME_NAMES, path)) || CHROME_NAMES[0],
            profile: join(home, BROWSER_FOLDER),
            events,
          })
      : null,
    run: async (args, sessionEnv) => {
      const installed = await command
      if (!installed) throw new Error(words.noBrowserCommand)
      await installed.run(args, sessionEnv)
    },
    log,
  })
  const install = async (): Promise<AgentBrowserCommand | null> => {
    const real = await findAgentBrowser(path, commandFolder)
    if (!real) {
      log('agent-browser is not installed here, so the agents have no browser command.')
      return null
    }
    return installAgentBrowserCommand({
      folder: commandFolder,
      command: real,
      gate: {
        residentOf(token) {
          const identity = resolveGatewayLaunchToken(token)
          return identity ? chats.residentOf(identity) : null
        },
        begin: screens.begin,
        end: screens.end,
      },
    })
  }
  if (browser) {
    leadAgentPath(commandFolder)
    command = install()
    command.catch((error: unknown) => log(`The agents' browser command could not be set up: ${errorMessage(error)}`))
  }

  const toolDeps = { browser, residentOf: chats.residentOf, askForHelp: screens.askForHelp }
  return {
    ...screens,
    chat: chats.chat,
    residentOf: chats.residentOf,
    instructionFor: chats.instructionFor,
    async forget(id) {
      const forgotten = await chats.forget(id)
      if (forgotten.ok) await screens.forget(id)
      return forgotten
    },
    tools: createComputerTools(toolDeps),
    offered: (tools, context) => forResidentsOnly(toolDeps, tools, context),
    async dispose() {
      await screens.close()
      await command.then(
        (installed) => installed?.dispose(),
        () => undefined,
      )
    },
  }
}
