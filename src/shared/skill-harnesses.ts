import type { SkillHarness } from './skills'

export const SKILL_PACK_HARNESSES: readonly SkillHarness[] = [
  'claude',
  'codex',
  'cursor',
  'gemini',
  'opencode',
  'grok',
  'agents',
]

// Each harness's folder inside a project, where a skill installed in that
// project goes. A global install joins the same name onto the home folder,
// which is the runtime's config folder only while that is the global one.
export const SKILL_HARNESS_DIR: Record<SkillHarness, string> = {
  claude: '.claude', // agent-config-dir-allow: a project's folder.
  codex: '.codex', // agent-config-dir-allow: a project's folder.
  cursor: '.cursor', // agent-config-dir-allow: a project's folder.
  gemini: '.gemini', // agent-config-dir-allow: a project's folder.
  opencode: '.opencode',
  grok: '.grok', // agent-config-dir-allow: a project's folder.
  agents: '.agents',
}
