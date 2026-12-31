import type { JSX } from 'react'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { AgentCli } from '../../../../../shared/workspace'
import { isCustomAgentCli } from '../../../../../shared/custom-agents'
import { customAgentName } from '../../../utils/customAgentNames'
import CliIcon from '../../CliIcon'
import { useConversationLinkContext } from './conversationLinkContext'

// not-copy: A table of product names for each harness, which are names rather than words.
const CLI_NAMES: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  grok: 'Grok Build',
  opencode: 'OpenCode',
  'kimi-code': 'Kimi Code',
  'kimi-claude': 'Kimi Code',
  muse: 'Muse',
  zai: 'Z.AI',
  antigravity: 'Antigravity',
}

/** A harness as a person reads its name. */
export function harnessName(cli: string): string {
  if (isCustomAgentCli(cli)) return customAgentName(cli)
  // Own keys only: an extension's AgentIcon names any id, and "constructor"
  // must not read the object's prototype.
  return Object.hasOwn(CLI_NAMES, cli) ? CLI_NAMES[cli]! : cli
}

// A sub-agent is drawn as the harness doing the work, whichever model that
// harness is driving (owner ruling 2026-11-05): a reviewer on Cursor wears
// Cursor's mark, even with Grok under it. The words beside it name the model.
export function SubagentIcon({
  cli,
  className = 'icon-sm shrink-0',
}: {
  cli: AgentCli | null | undefined
  className?: string
}): JSX.Element | null {
  return cli ? <CliIcon cli={cli} className={className} /> : null
}

/** The CLI of the chat these lanes belong to, from its binding or else its record here. */
export function useLaneParentCli(): AgentCli | null {
  const context = useConversationLinkContext()
  const conversation = useWorkspaceStore((state) =>
    context?.workspaceId && context.agentId
      ? state.workspaces.find((workspace) => workspace.id === context.workspaceId)?.agents[context.agentId]
          ?.conversation
      : undefined,
  )
  return cliForConversationProvider(context?.providerId || conversation?.providerId) as AgentCli | null
}
