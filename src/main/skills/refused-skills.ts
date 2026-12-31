import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { machinePolicy } from '../../server/policy/machine-policy'
import { mcpServerRefused, skillSourceRefusal } from '../../server/policy/skill-sources-policy'
import { localAgentConfigContext, skillHarnessFolder } from '../../server/platform/agent-config-dirs'
import { copy } from '../../shared/copy'
import type { McpSettings } from '../../shared/ipc/mcp'
import { policyListsSkillSources } from '../../shared/policy/skill-sources'
import { SKILL_HARNESS_DIR, SKILL_PACK_HARNESSES } from '../../shared/skill-harnesses'
import type { SkillHarness } from '../../shared/skills'
import type { McpConfigService } from '../mcp-config-service'
import { readSkillProvenance } from './install'

// Skills that were installed from a source which the managed policy refuses
// now (docs/managed-policy.md, `limits.skills.allowSources`).
//
// An agent CLI reads every folder in its `skills` folders by itself, so an
// agent does not start while such a skill is where it would read it. This only
// reads: the person's files are theirs to move or delete. The marker that an
// install writes says where a skill came from. A folder without one is
// BuildDog's own skill or the person's, and is never refused.

/** An installed copy whose source is refused, and why, in words for the person. */
export type RefusedSkillCopy = { dirName: string; path: string; harness: SkillHarness; refusal: string }

/**
 * The refused copies that an agent in `folder` would read: in that folder, in
 * the ones above it up to its checkout's root, and in the home. Without a list
 * in the policy no file is looked at. With one, it lists the `skills` folders
 * and reads one marker for each skill, and goes no deeper.
 */
export async function refusedSkillCopies(folder: string | null, home: string = homedir()): Promise<RefusedSkillCopy[]> {
  if (!policyListsSkillSources(machinePolicy())) return []
  // A chat can use either setup, whichever one the machine uses for new chats.
  const setups = (['builddog', 'global'] as const).map((setup) => localAgentConfigContext(home, process.env, setup))
  const places = new Map<string, SkillHarness>()
  for (const root of [...(folder ? await foldersUpToCheckout(folder) : []), resolve(home)]) {
    for (const harness of SKILL_PACK_HARNESSES) {
      for (const setup of setups) {
        const place = skillHarnessFolder(root, harness, SKILL_HARNESS_DIR[harness], setup)
        if (place !== null) places.set(join(place, 'skills'), harness)
      }
    }
  }
  const found = await Promise.all([...places].map(([dir, harness]) => refusedIn(dir, harness)))
  return found.flat()
}

/** The folder and the ones above it up to the one with `.git`; the folder alone when it is in no checkout. */
export async function foldersUpToCheckout(folder: string): Promise<string[]> {
  const folders: string[] = []
  for (let at = resolve(folder); ; at = dirname(at)) {
    folders.push(at)
    if (await stat(join(at, '.git')).catch(() => null)) return folders
    if (dirname(at) === at) return folders.slice(0, 1)
  }
}

async function refusedIn(dir: string, harness: SkillHarness): Promise<RefusedSkillCopy[]> {
  const found: RefusedSkillCopy[] = []
  for (const dirName of await readdir(dir).catch(() => [])) {
    const path = join(dir, dirName)
    const provenance = await readSkillProvenance(path)
    const refusal = provenance && skillSourceRefusal(provenance.sourceId)
    if (refusal) found.push({ dirName, path, harness, refusal })
  }
  return found
}

/**
 * Asked before an agent starts in a folder. Refuses, and says what to remove
 * and where, while a refused skill is there. The MCP servers of refused
 * plugins are taken out of the CLIs' configs, where an earlier sync may have
 * written them for the CLI to read by itself.
 */
export async function refusedSourcesGate(input: {
  workspaceRoot: string
  settings: McpSettings | undefined
  mcpConfig: Pick<McpConfigService, 'sync'>
  /** What the person calls this machine: they may be reading this on another one. */
  machine: string
  home?: string
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const copies = await refusedSkillCopies(input.workspaceRoot, input.home)
  const [first] = copies
  if (first) {
    const others = new Set(copies.map((each) => each.dirName)).size - 1
    return {
      ok: false,
      message: copy.server.policy.refusedSkillInstalled(
        first.refusal,
        first.dirName,
        first.path,
        input.machine,
        others,
      ),
    }
  }
  const refused = Object.values(input.settings?.servers ?? {}).filter(mcpServerRefused)
  if (refused.length === 0) return { ok: true }
  const synced = await input.mcpConfig.sync({
    workspaceRoot: input.workspaceRoot,
    settings: { syncEnabled: true, servers: Object.fromEntries(refused.map((server) => [server.id, server])) },
    clients: [...new Set(refused.flatMap((server) => server.clients))],
  })
  return synced.ok ? { ok: true } : { ok: false, message: synced.message }
}
