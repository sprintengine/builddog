import {
  STUDIO_AGENT_SETUP_CAPABILITY,
  type AgentConfigAdoptInput,
  type AgentConfigAdoptResult,
  type AgentConfigDetectInput,
  type AgentConfigDetectResult,
  type BuiltinSkill,
  type BuiltinSkillStatus,
  type McpSyncInput,
  type McpSyncResult,
  type KnowledgeRootStatus,
} from '../../../../packages/studio-protocol/src/public'
import { windowStudioAsk } from './windowStudioAsk'
import { copy } from '../../../shared/copy'

// The window's way to what its Studio's agents are set up with beyond their
// CLIs: the Studio protocol's `knowledge.resolveRoot`, `mcp.sync`,
// `agentConfig.*` and `builtinSkills.*`, over the window's own connection, as
// every other client reaches them. The members keep the names the window has
// always called them by, so a caller changes only where it imports them from.

type Workspace = { workspaceRoot: string | null }
type KnowledgeRoot = Workspace & { relativeRoot: string | null }

export type AgentSetupApi = {
  knowledgeResolveRoot(input: KnowledgeRoot): Promise<KnowledgeRootStatus>
  mcpSync(input: McpSyncInput): Promise<McpSyncResult>
  detectExistingAgentConfig(input?: AgentConfigDetectInput): Promise<AgentConfigDetectResult>
  adoptAgentConfig(input: AgentConfigAdoptInput): Promise<AgentConfigAdoptResult>
  builtinSkillsList(): Promise<BuiltinSkill[]>
  builtinSkillStatus(input: { workspaceRoot: string | null; skillId: string }): Promise<BuiltinSkillStatus>
}

const { call, act } = windowStudioAsk(STUDIO_AGENT_SETUP_CAPABILITY, copy.studio.agentSetup.thisCopyOfBuildDogIs)

export { windowHasStudio } from './windowStudioClient'

export const agentSetupApi: AgentSetupApi = {
  knowledgeResolveRoot: ({ workspaceRoot, relativeRoot }) =>
    call('knowledge.resolveRoot', { workspaceFolder: workspaceRoot, relativeRoot }),
  mcpSync: (input) => act('mcp.sync', input),
  detectExistingAgentConfig: (input = {}) => call('agentConfig.detect', input),
  adoptAgentConfig: (input) => act('agentConfig.adopt', input),
  builtinSkillsList: async () => (await call('builtinSkills.list', {})).skills,
  builtinSkillStatus: ({ workspaceRoot, skillId }) =>
    call('builtinSkills.status', { workspaceFolder: workspaceRoot, skillId }),
}
