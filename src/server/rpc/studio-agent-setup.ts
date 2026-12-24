import type { StudioAgentSetupMethod, StudioAgentSetupMethodMap } from '../../../packages/studio-protocol/src/public'
import { resolve } from 'node:path'
import { isMachinePath } from '../../shared/machine-paths'
import type { StudioAgentSetup } from '../agent-setup/agent-setup-domain'
import { copy } from '../../shared/copy'
import type { StudioPathPurpose } from './studio-rpc-types'
import {
  ok,
  refuse,
  serve,
  unknownFolder,
  unserved,
  type Answered,
  type FamilyHandlers,
  type MayName,
  type StudioAsking,
} from './studio-rpc-answers'

// The router's answers to `knowledge.resolveRoot`, `mcp.sync`,
// `agentConfig.*` and `builtinSkills.*`: each method's domain
// call, once the router has held the grant to the method's scope. The rule of
// their own: a workspace folder a client that is not an owner names must be
// one Studio knows (as a file's; the wire calls it `workspaceFolder`, never a
// conversation's `workspaceRoot` address, which only an owner names), and a workspace on an SSH machine is answered in words, as
// the window's IPC answered it, until that machine's own server serves it.

export function createStudioAgentSetupHandlers(
  /** The services; without them, every method is answered `unavailable`. */
  setup: StudioAgentSetup | undefined,
  mayName: MayName,
): FamilyHandlers<StudioAgentSetupMethodMap> {
  /**
   * Answer from the domain about a workspace the asker may name, or why not.
   * A knowledge folder under it is held to the same rule, resolved: a relative
   * root may climb (`../notes`), and it must not climb out of what the asker
   * may name. A method that writes into the workspace (`purpose`) names only
   * one the asker may change.
   */
  async function about<T>(
    method: StudioAgentSetupMethod,
    workspaceRoot: string | null,
    asking: StudioAsking,
    purpose: StudioPathPurpose,
    answer: (domain: StudioAgentSetup) => Promise<T> | T,
    knowledgeRoot: string | null = null,
  ): Promise<Answered<T, 'unavailable' | 'not_found'>> {
    if (!setup) return unserved(method)
    if (workspaceRoot !== null) {
      if (isMachinePath(workspaceRoot))
        return refuse('unavailable', copy.server.rpc.studioAgentSetup.notAvailableForSSHMachines(method))
      if (!(await mayName(workspaceRoot, asking, purpose))) return unknownFolder()
      if (knowledgeRoot !== null && !(await mayName(resolve(workspaceRoot, knowledgeRoot), asking, purpose)))
        return unknownFolder()
    }
    return ok(await answer(setup))
  }

  /** Answer about the project a folder belongs to, where this Studio keeps that (`kept`) and the asker may name it. */
  const project = async <D, T>(
    method: StudioAgentSetupMethod,
    kept: D | undefined,
    folder: string,
    asking: StudioAsking,
    answer: (kept: D) => Promise<T> | T,
  ): Promise<Answered<T, 'unavailable' | 'not_found'>> =>
    kept ? about(method, folder, asking, 'read', () => answer(kept)) : unserved(method)

  return {
    'knowledge.resolveRoot': ({ workspaceFolder, relativeRoot }, asking) =>
      about(
        'knowledge.resolveRoot',
        workspaceFolder,
        asking,
        'read',
        (domain) => domain.resolveKnowledgeRoot(workspaceFolder, relativeRoot),
        relativeRoot,
      ),
    'mcp.sync': ({ commandId: _commandId, ...input }, asking) =>
      about('mcp.sync', input.workspaceRoot, asking, 'write', (domain) => domain.syncMcp(input)),
    'agentConfig.detect': (input) => serve('agentConfig.detect', setup, (domain) => domain.detectAgentConfig(input)),
    'agentConfig.adopt': ({ commandId: _commandId, ...input }, asking) =>
      about('agentConfig.adopt', input.workspaceRoot, asking, 'write', (domain) => domain.adoptAgentConfig(input)),
    'builtinSkills.list': () =>
      serve('builtinSkills.list', setup, async (domain) => ({ skills: await domain.builtinSkills() })),
    'builtinSkills.status': ({ workspaceFolder, skillId }, asking) =>
      about('builtinSkills.status', workspaceFolder, asking, 'read', (domain) =>
        domain.builtinSkillStatus(workspaceFolder, skillId),
      ),
    'knowledgeBase.get': ({ folder }, asking) =>
      project('knowledgeBase.get', setup?.knowledgeBases, folder, asking, (bases) => bases.get(folder)),
    'knowledgeBase.set': async ({ commandId: _commandId, folder, choice }, asking) => {
      // A folder picked is one the asker may name, as the project's is: a
      // paired device points the agents only at folders Studio knows.
      if (choice?.kind === 'folder' && !(await mayName(choice.path, asking, 'read'))) return unknownFolder()
      // A clone with this machine's GitHub account, or a server started with
      // its keys in every chat: what a settings change may do, not a workspace's.
      if (
        (choice?.kind === 'repository' || choice?.kind === 'mcp') &&
        !asking.grant.owner &&
        !asking.grant.scopes.includes('settings:write')
      )
        return refuse('scope_required', copy.server.knowledgeBases.needsSettingsWrite)
      const answer = await project('knowledgeBase.set', setup?.knowledgeBases, folder, asking, (bases) =>
        bases.set(folder, choice),
      )
      if (!answer.ok) return answer
      return answer.result.ok ? ok(answer.result.view) : refuse('not_found', answer.result.message)
    },
    'knowledgeBase.repositories': ({ query }) =>
      serve('knowledgeBase.repositories', setup?.knowledgeBases, (bases) => bases.repositories(query)),
    'newChatMemory.get': ({ folder }, asking) =>
      project('newChatMemory.get', setup?.newChatMemory, folder, asking, (memory) => memory.get(folder)),
    'newChatMemory.set': ({ commandId: _commandId, folder, worktree }, asking) =>
      project('newChatMemory.set', setup?.newChatMemory, folder, asking, (memory) => memory.set(folder, worktree)),
  }
}
