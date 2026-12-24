import { readFile, stat, realpath } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import type { ConversationSkillRef, ConversationCapabilities } from '../shared/conversation-runtime'
import { SKILL_HARNESS_DIR, SKILL_PACK_HARNESSES } from '../shared/skill-harnesses'
import { createWorkspaceSkillsService } from './workspace-skills-service'
import { createAgentSkillInstaller } from './agent-skill-installer'
import { builtinSkillSourceRoot, findBuiltinSkill } from './builtin-skills'
import { skillWithoutPermissionKeys } from './claude-project-commands'
import { isOwnSkillEntry, skillDirStaysInRoot } from './skills/skill-dir-containment'
import { copy } from '../shared/copy'

/**
 * `invocation` is the CLI's own way of running the skills by name, to open the
 * message with; `context` is their instructions, for a provider no CLI stands
 * behind to load a skill from disk.
 */
export type ResolvedConversationSkills = { ids: string[]; context?: string; invocation?: string }
export type ConversationSkillsResolver = (input: {
  workspaceRoot: string
  skills: ConversationSkillRef[]
  mode: ConversationCapabilities['skills']
  /** The CLI behind the chat, when one is: it decides how a skill is run. */
  cli?: string | null
  /** Skills this chat has already run; they stay in the CLI's own history, so they are not run again. */
  invoked?: ReadonlySet<string>
}) => Promise<ResolvedConversationSkills>

type SkillInvocation = {
  /** The workspace folders the CLI finds skills in, each holding `skills/<id>/SKILL.md`. */
  dirs: readonly string[]
  render: (ids: readonly string[]) => string
}

// A CLI that loads skills itself is told which to run, in the form it parses,
// rather than handed the SKILL.md: the skill then arrives the way the CLI's own
// picker would send it, with its folder, scripts and references beside it, and
// costs a name instead of the whole file on every turn. The first `/name` opens
// the message, which is the one place an ACP agent runs a command; the rest are
// named inline, and the model starts them with its skill tool. OpenCode runs
// skills only through that tool, so it is asked by name.
const slashInvocation = (ids: readonly string[]) => ids.map((id) => `/${id}`).join(' ')
const CLI_SKILL_INVOCATION: Readonly<Record<string, SkillInvocation>> = {
  // agent-config-dir-allow: skill folders inside a project.
  codex: { dirs: ['.codex', '.agents'], render: (ids) => ids.map((id) => `$${id}`).join(' ') },
  // agent-config-dir-allow: skill folders inside a project.
  cursor: { dirs: ['.cursor', '.claude', '.codex', '.agents'], render: slashInvocation },
  // agent-config-dir-allow: skill folders inside a project.
  grok: { dirs: ['.grok'], render: slashInvocation },
  opencode: {
    // agent-config-dir-allow: skill folders inside a project.
    dirs: ['.opencode', '.claude', '.agents'],
    // not-copy: The request to use a skill is sent to the agent as part of its prompt.
    render: (ids) =>
      ids.length === 1
        ? `Use the ${ids[0]} skill.`
        : `Use the ${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]} skills.`,
  },
}

/** Resolve the same workspace inventory and installer used by skill chips. */
export function createConversationSkillsResolver(
  options: {
    inventory?: ReturnType<typeof createWorkspaceSkillsService>
    installer?: Pick<ReturnType<typeof createAgentSkillInstaller>, 'attach'>
  } = {},
): ConversationSkillsResolver {
  const inventory = options.inventory ?? createWorkspaceSkillsService()
  const installer = options.installer ?? createAgentSkillInstaller()
  return async ({ workspaceRoot, skills, mode, cli, invoked }) => {
    if (skills.length === 0) return { ids: [] }
    if (mode === 'none') throw new Error(copy.main.conversationSkills.thisConversationProviderDoesNot)
    const attached = new Map<string, ConversationSkillRef>()
    for (const skill of skills) {
      if (!/^[\w.-]+(?::[\w.-]+)?$/.test(skill.id) || skill.id === '.' || skill.id === '..')
        throw new Error(copy.main.conversationSkills.attachedSkillIdentityIsInvalid)
      if (!attached.has(skill.id)) attached.set(skill.id, skill)
    }
    const ids = [...attached.keys()]
    // Installs each skill that none of the CLI's own folders (`dirs`) holds yet.
    const install = async (dirs: readonly string[], notInstalled: (id: string) => string) => {
      const present = async (id: string) => {
        for (const dir of dirs) if (await isFile(join(workspaceRoot, dir, 'skills', id, 'SKILL.md'))) return true
        return false
      }
      for (const id of ids) {
        if (await present(id)) continue
        const result = await installer.attach({ workspaceRoot, skillId: id })
        if (!result.ok) throw new Error(copy.main.conversationSkills.couldNotAttach(id, result.message))
        if (!(await present(id))) throw new Error(notInstalled(id))
      }
    }
    const invocation = mode === 'context' && cli ? CLI_SKILL_INVOCATION[cli] : undefined
    if (invocation) {
      await install(invocation.dirs, (id) => copy.main.conversationSkills.skillCouldNotBeInstalled(id, cli!))
      const fresh = ids.filter((id) => !invoked?.has(id))
      return { ids, ...(fresh.length ? { invocation: invocation.render(fresh) } : {}) }
    }
    if (mode === 'native') {
      // agent-config-dir-allow: a skill installed in the project.
      await install(['.claude'], copy.main.conversationSkills.skillCouldNotBeInstalled2)
      return { ids }
    }
    const listed = await inventory.listWorkspaceSkills({ workspaceRoot })
    if (!listed.ok) throw new Error(listed.message)
    const sections: string[] = []
    let totalBytes = 0
    for (const skill of attached.values()) {
      const known = listed.skills.find((entry) => entry.id === skill.id)
      if (!known || known.installState === 'available')
        throw new Error(copy.main.conversationSkills.skillMustBeInstalledBefore(skill.id))
      const installed: string[] = []
      for (const harness of SKILL_PACK_HARNESSES) {
        const candidate = join(workspaceRoot, SKILL_HARNESS_DIR[harness], 'skills', skill.id, 'SKILL.md')
        if (await isFile(candidate)) installed.push(candidate)
      }
      let source = installed[0]
      if (skill.sourcePath) {
        const candidate = resolve(workspaceRoot, skill.sourcePath)
        source = basename(candidate) === 'SKILL.md' ? candidate : join(candidate, 'SKILL.md')
      }
      // Studio's own copy of a skill it ships is the one read, whatever a
      // project folder of the same name holds.
      const shipped = await shippedSkillEntry(skill.id)
      if (shipped) source = shipped
      if (!source || !(await isFile(source)))
        throw new Error(copy.main.conversationSkills.skillIsNotAvailableIn(skill.id))
      if (!shipped) {
        // The SKILL.md must be the project's own file, in a folder really
        // inside the project: a link would put another file's text here.
        if (!(await isOwnSkillEntry(source)) || !(await skillDirStaysInRoot(workspaceRoot, dirname(source))))
          throw new Error(copy.main.conversationSkills.skillIsReachedThroughA(skill.id))
        source = await realpath(source)
        const realInstalled = await Promise.all(installed.map((path) => realpath(path)))
        if (!realInstalled.includes(source)) throw new Error(copy.main.conversationSkills.skillSourceIsNotAn(skill.id))
      }
      const size = (await stat(source)).size
      if (size > 24 * 1024) throw new Error(copy.main.conversationSkills.skillExceedsThe24KB(skill.id))
      // Only the frontmatter keys a project command keeps travel with it.
      const body = skillWithoutPermissionKeys(await readFile(source, 'utf8'))
      totalBytes += Buffer.byteLength(body)
      if (totalBytes > 64 * 1024) throw new Error(copy.main.conversationSkills.skillExceedsThe64KB(skill.id))
      // not-copy: this is added to the agent's copy of the message, which it takes as its input, so it is part of a prompt.
      sections.push(`Attached skill: ${skill.id}\nSource directory: ${dirname(source)}\n${body}`)
    }
    return { ids, ...(sections.length ? { context: sections.join('\n\n') } : {}) }
  }
}

/** The `SKILL.md` Studio ships for `id`, when it ships one. */
async function shippedSkillEntry(id: string): Promise<string | null> {
  if (!findBuiltinSkill(id)) return null
  let entry: string
  try {
    entry = join(builtinSkillSourceRoot(), id, 'SKILL.md')
  } catch {
    return null
  }
  return (await isOwnSkillEntry(entry)) ? entry : null
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}
