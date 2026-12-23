import { copy } from '../../../shared/copy'
import {
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
} from '../../../shared/modules/mcp-tools'
import { gatewayCallSignal, gatewayConversation } from '../../tools/client-tool-gateway'
import type { HelpOutcome } from './resident-screens'

// `computer.ask_for_help`: a long-lived agent asks the person to do something
// in its browser that only they can, such as signing in, and waits until they
// hand back. Only the agents' own chats are offered it.

export const ASK_FOR_HELP_TOOL = 'computer.ask_for_help'
const REASON_MAX_CHARS = 200

export type ComputerToolsDeps = {
  /** Whether there is a browser for the person to help in. */
  browser: boolean
  residentOf(chat: { workspaceId?: string }): string | null
  askForHelp(resident: string, reason: string, options: { signal?: AbortSignal }): Promise<HelpOutcome>
}

/** The resident whose chat a connection proved that it belongs to. */
function callerOf(deps: ComputerToolsDeps, context: McpConnectionContext | undefined): string | null {
  const chat = gatewayConversation(context)
  return chat ? deps.residentOf(chat) : null
}

/** What a caller is offered: `computer.*` goes to the agents' own chats alone. */
export function forResidentsOnly(
  deps: ComputerToolsDeps,
  tools: McpToolRegistration[],
  context: McpConnectionContext | undefined,
): McpToolRegistration[] {
  return deps.browser && callerOf(deps, context) ? tools : tools.filter((tool) => tool.name !== ASK_FOR_HELP_TOOL)
}

export function createComputerTools(deps: ComputerToolsDeps): McpToolRegistration[] {
  const words = copy.server.residentsComputer
  return [
    {
      name: ASK_FOR_HELP_TOOL,
      description:
        'Ask the person to do something in your browser that only they can do, such as signing in, typing a code that ' +
        'was sent to them, or passing a check that you are human. First open the page where they should do it. They ' +
        'see your reason and your page, take control, and hand back when they are done. This call waits until then, ' +
        'which may take many minutes. Answers `outcome`: "handed-back" when they handed back, or "timed-out" when ' +
        'nobody did for a long time. Take a new snapshot of the page afterwards, because it has changed.',
      inputSchema: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: `What you need them to do, in one short sentence of at most ${REASON_MAX_CHARS} characters.`,
          },
        },
        required: ['reason'],
        additionalProperties: false,
      },
      handler: async (args, context) => {
        const reason = typeof args.reason === 'string' ? args.reason.trim() : ''
        if (!reason || reason.length > REASON_MAX_CHARS)
          return toolError('invalid_arguments', words.reasonMustBe(REASON_MAX_CHARS))
        const resident = callerOf(deps, context)
        if (!resident) return toolError('unavailable', words.onlyForTheAgents)
        if (!deps.browser) return toolError('unavailable', words.noBrowser)
        const signal = gatewayCallSignal()
        const outcome = await deps.askForHelp(resident, reason, signal ? { signal } : {})
        if (outcome === 'already-asked') return toolError('busy', words.alreadyAsked)
        if (outcome === 'cancelled') return toolError('cancelled', words.askingWasStopped)
        return toolSuccess({
          ok: true,
          outcome,
          message: outcome === 'handed-back' ? words.personHandedBack : words.nobodyHelped,
        })
      },
    },
  ]
}
