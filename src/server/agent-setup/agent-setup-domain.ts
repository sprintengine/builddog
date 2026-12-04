import type {
  AgentConfigAdoptInput,
  AgentConfigAdoptResult,
  AgentConfigDetectInput,
  AgentConfigDetectResult,
  BuiltinSkill,
  BuiltinSkillStatus,
  McpSyncInput,
  McpSyncResult,
  KnowledgeRootStatus,
  StudioAreaSkillChoices,
  StudioAreaSkillId,
} from '../../../packages/studio-protocol/src/public'
import { resolveKnowledgeRoot } from '../../main/knowledge-root'
import type { StudioKnowledgeBases } from './knowledge-bases'
import type { StudioNewChatMemory } from './new-chat-memory'

// What a Studio's agents are set up with beyond their CLIs, as the Studio
// protocol serves it (`knowledge.resolveRoot`, `mcp.sync`,
// `agentConfig.*`, `builtinSkills.*`, `areaSkills.*`): one domain the RPC
// router answers from, for the app's own windows and every other client
// alike. The services behind it are the core's, composed in every Studio
// (core/studio-agent-services.ts); who may ask is the router's to hold.

export type StudioAgentSetup = {
  resolveKnowledgeRoot(workspaceRoot: string | null, relativeRoot: string | null): Promise<KnowledgeRootStatus>
  syncMcp(input: McpSyncInput): Promise<McpSyncResult>
  detectAgentConfig(input: AgentConfigDetectInput): Promise<AgentConfigDetectResult>
  adoptAgentConfig(input: AgentConfigAdoptInput): Promise<AgentConfigAdoptResult>
  builtinSkills(): Promise<BuiltinSkill[]>
  builtinSkillStatus(workspaceRoot: string | null, skillId: string): Promise<BuiltinSkillStatus>
  areaSkills(): StudioAreaSkillChoices
  setAreaSkillEnabled(skillId: StudioAreaSkillId, enabled: boolean): Promise<StudioAreaSkillChoices>
  dismissAreaSkill(skillId: StudioAreaSkillId): Promise<StudioAreaSkillChoices>
  onAreaSkillsChanged(listener: (choices: StudioAreaSkillChoices) => void): () => void
  /**
   * Each project's knowledge base (`knowledgeBase.*`), where the Studio holds
   * the workspace records that say which project a folder belongs to.
   */
  knowledgeBases?: StudioKnowledgeBases
  /**
   * What each project's New chat remembers (`newChatMemory.*`), kept beside
   * the knowledge bases for the same reason: the project a folder belongs to
   * is read off the workspace records.
   */
  newChatMemory?: StudioNewChatMemory
}

export type StudioAgentSetupDeps = {
  mcp: { sync(input: McpSyncInput): Promise<McpSyncResult> }
  agentConfig: {
    detect(input?: AgentConfigDetectInput): Promise<AgentConfigDetectResult>
    adopt(input: AgentConfigAdoptInput): Promise<AgentConfigAdoptResult>
  }
  builtinSkills: {
    list(): Promise<BuiltinSkill[]>
    getStatus(workspaceRoot: string | null, skillId: string): Promise<BuiltinSkillStatus>
  }
  areaSkills: {
    read(): StudioAreaSkillChoices
    setEnabled(id: StudioAreaSkillId, enabled: boolean): Promise<StudioAreaSkillChoices>
    dismiss(id: StudioAreaSkillId): Promise<StudioAreaSkillChoices>
    onChange(listener: (choices: StudioAreaSkillChoices) => void): () => void
  }
}

export function createStudioAgentSetup(deps: StudioAgentSetupDeps): StudioAgentSetup {
  return {
    resolveKnowledgeRoot: (workspaceRoot, relativeRoot) => resolveKnowledgeRoot(workspaceRoot, relativeRoot),
    syncMcp: (input) => deps.mcp.sync(input),
    detectAgentConfig: (input) => deps.agentConfig.detect(input),
    adoptAgentConfig: (input) => deps.agentConfig.adopt(input),
    builtinSkills: () => deps.builtinSkills.list(),
    builtinSkillStatus: (workspaceRoot, skillId) => deps.builtinSkills.getStatus(workspaceRoot, skillId),
    areaSkills: () => deps.areaSkills.read(),
    setAreaSkillEnabled: (skillId, enabled) => deps.areaSkills.setEnabled(skillId, enabled),
    dismissAreaSkill: (skillId) => deps.areaSkills.dismiss(skillId),
    onAreaSkillsChanged: (listener) => deps.areaSkills.onChange(listener),
  }
}
