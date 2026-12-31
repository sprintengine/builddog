import { toolError, type McpToolRegistration, type McpToolResult } from '../../shared/modules/mcp-tools'
import { CLI_TOOL_IDS, cliTool, isCliToolId } from '../../shared/cli-tools'
import { installsRefusal } from '../../server/policy/installs-policy'
import { copy } from '../../shared/copy'

// How an agent puts a command-line tool that it needs in front of the person,
// as `plugin.offer` does a plugin: a card in the chat with an Install button.
// The agent names the tool by an id from BuildDog's own list
// (src/shared/cli-tools.ts), never by a command, and the card is drawn and run
// from that list. Nothing is installed here. The person presses Install, and
// the install runs in a terminal on this computer that they can see.

export const CLI_TOOL_OFFER_TOOL = 'plugin.offer_tool'

export function createCliToolOfferTool(): McpToolRegistration {
  return {
    name: CLI_TOOL_OFFER_TOOL,
    // not-copy: The tool's description, which the agent reads as its input.
    description:
      'Show the person a command-line tool that the task needs and this computer lacks, as a card in this chat ' +
      `with an Install button. The tools are ${CLI_TOOL_IDS.join(', ')}: gh for GitHub, wrangler for Cloudflare and ` +
      'adb for Android phones. Use it when a command fails because the tool is missing or not signed in, instead ' +
      'of installing it yourself; say in your reply why you are offering it. The install, and then the sign-in, ' +
      'run in a terminal on this computer when the person presses the button, so do not wait for it: carry on, ' +
      'or end your turn and let them tell you when it is in.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string', enum: [...CLI_TOOL_IDS], description: 'Which tool.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
    mutates: false,
    handler: async (args): Promise<McpToolResult> => {
      const { toolId } = args
      if (!isCliToolId(toolId)) {
        return toolError('invalid_arguments', copy.main.automation.cliToolOffer.toolIdIsOneOf(CLI_TOOL_IDS.join(', ')))
      }
      const refused = installsRefusal()
      if (refused) return toolError('unavailable', refused)
      const tool = cliTool(toolId)
      const structured = {
        ok: true,
        toolId,
        name: tool.name,
        description: tool.description,
        shown: copy.main.automation.cliToolOffer.theCardIsInTheChat,
      }
      return { content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }], structuredContent: structured }
    },
  }
}
