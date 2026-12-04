import type {
  StudioAgentSetupMethod,
  StudioAgentSetupMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import { resolve } from 'node:path'
import { isMachinePath } from '../../shared/machine-paths'
import type { StudioAgentSetup } from '../agent-setup/agent-setup-domain'
import type { StudioKnowledgeBases } from '../agent-setup/knowledge-bases'
import type { StudioNewChatMemory } from '../agent-setup/new-chat-memory'
import { copy } from '../../shared/copy'
import type { StudioPathPurpose, StudioRequestContext } from './studio-rpc-types'

// The router's answers to `knowledge.resolveRoot`, `mcp.sync`,
// `agentConfig.*`, `builtinSkills.*` and `areaSkills.*`: each method's domain
// call, once the router has held the grant to the method's scope. The rule of
// their own: a workspace folder a client that is not an owner names must be
// one Studio knows (as a file's; the wire calls it `workspaceFolder`, never a
// conversation's `workspaceRoot` address, which only an owner names), and a workspace on an SSH machine is answered in words, as
// the window's IPC answered it, until that machine's own server serves it.

type Asking = { grant: StudioGrant; context: StudioRequestContext }

export type StudioAgentSetupHandlers = {
  readonly [M in StudioAgentSetupMethod]: StudioHandlerOf<StudioAgentSetupMethodMap[M], Asking>
}

export type StudioAgentSetupHandlerOptions = {
  /** The services; without them, every method is answered `unavailable`. */
  setup?: StudioAgentSetup
  /** Whether the asker may name this folder to read or write there: any, for an owner's own connection; else one Studio knows for it. */
  mayName(path: string, asking: Asking, purpose: StudioPathPurpose): Promise<boolean>
}

const UNKNOWN_FOLDER = 'That folder is not one BuildDog knows.'

function onMachine(method: string): string {
  return `Not available for SSH machines yet (BuildDog's ${method}).`
}

type Refused<C extends 'unavailable' | 'not_found'> = { ok: false; error: { code: C; message: string } }

const refuse = <C extends 'unavailable' | 'not_found'>(code: C, message: string): Refused<C> => ({
  ok: false,
  error: { code, message },
})

function ok<T>(result: T): { ok: true; result: T } {
  return { ok: true, result }
}

export function createStudioAgentSetupHandlers(options: StudioAgentSetupHandlerOptions): StudioAgentSetupHandlers {
  const { setup } = options
  const unserved = (method: StudioAgentSetupMethod) => refuse('unavailable', `This BuildDog does not serve ${method}.`)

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
    asking: Asking,
    purpose: StudioPathPurpose,
    answer: (domain: StudioAgentSetup) => Promise<T> | T,
    knowledgeRoot: string | null = null,
  ): Promise<{ ok: true; result: T } | Refused<'unavailable' | 'not_found'>> {
    if (!setup) return unserved(method)
    if (workspaceRoot !== null) {
      if (isMachinePath(workspaceRoot)) return refuse('unavailable', onMachine(method))
      if (!(await options.mayName(workspaceRoot, asking, purpose))) return refuse('not_found', UNKNOWN_FOLDER)
      if (knowledgeRoot !== null && !(await options.mayName(resolve(workspaceRoot, knowledgeRoot), asking, purpose)))
        return refuse('not_found', UNKNOWN_FOLDER)
    }
    return ok(await answer(setup))
  }

  /** Answer about the project a folder belongs to, where this Studio keeps knowledge bases and the asker may name it. */
  function knowledge<T>(
    method: StudioAgentSetupMethod,
    folder: string,
    asking: Asking,
    answer: (bases: StudioKnowledgeBases) => Promise<T>,
  ): Promise<{ ok: true; result: T } | Refused<'unavailable' | 'not_found'>> {
    const bases = setup?.knowledgeBases
    if (!bases) return Promise.resolve(unserved(method))
    return about(method, folder, asking, 'read', () => answer(bases))
  }

  /** Answer about the project a folder belongs to, where this Studio keeps New chat memory and the asker may name it. */
  function newChatMemory<T>(
    method: StudioAgentSetupMethod,
    folder: string,
    asking: Asking,
    answer: (memory: StudioNewChatMemory) => T,
  ): Promise<{ ok: true; result: T } | Refused<'unavailable' | 'not_found'>> {
    const memory = setup?.newChatMemory
    if (!memory) return Promise.resolve(unserved(method))
    return about(method, folder, asking, 'read', () => answer(memory))
  }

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
    'agentConfig.detect': async (input) =>
      setup ? ok(await setup.detectAgentConfig(input)) : unserved('agentConfig.detect'),
    'agentConfig.adopt': ({ commandId: _commandId, ...input }, asking) =>
      about('agentConfig.adopt', input.workspaceRoot, asking, 'write', (domain) => domain.adoptAgentConfig(input)),
    'builtinSkills.list': async () =>
      setup ? ok({ skills: await setup.builtinSkills() }) : unserved('builtinSkills.list'),
    'builtinSkills.status': ({ workspaceFolder, skillId }, asking) =>
      about('builtinSkills.status', workspaceFolder, asking, 'read', (domain) =>
        domain.builtinSkillStatus(workspaceFolder, skillId),
      ),
    'areaSkills.get': () => (setup ? ok(setup.areaSkills()) : unserved('areaSkills.get')),
    'areaSkills.setEnabled': async ({ skillId, enabled }) =>
      setup ? ok(await setup.setAreaSkillEnabled(skillId, enabled)) : unserved('areaSkills.setEnabled'),
    'areaSkills.dismiss': async ({ skillId }) =>
      setup ? ok(await setup.dismissAreaSkill(skillId)) : unserved('areaSkills.dismiss'),
    'knowledgeBase.get': ({ folder }, asking) =>
      knowledge('knowledgeBase.get', folder, asking, (bases) => bases.get(folder)),
    'knowledgeBase.set': async ({ commandId: _commandId, folder, choice }, asking) => {
      // A folder picked is one the asker may name, as the project's is: a
      // paired device points the agents only at folders Studio knows.
      if (choice?.kind === 'folder' && !(await options.mayName(choice.path, asking, 'read')))
        return refuse('not_found', UNKNOWN_FOLDER)
      // A clone with this machine's GitHub account, or a server started with
      // its keys in every chat: what a settings change may do, not a workspace's.
      if (
        (choice?.kind === 'repository' || choice?.kind === 'mcp') &&
        !asking.grant.owner &&
        !asking.grant.scopes.includes('settings:write')
      )
        return {
          ok: false as const,
          error: { code: 'scope_required' as const, message: copy.server.knowledgeBases.needsSettingsWrite },
        }
      const answer = await knowledge('knowledgeBase.set', folder, asking, (bases) => bases.set(folder, choice))
      if (!answer.ok) return answer
      return answer.result.ok ? ok(answer.result.view) : refuse('not_found', answer.result.message)
    },
    'knowledgeBase.repositories': async ({ query }) =>
      setup?.knowledgeBases
        ? ok(await setup.knowledgeBases.repositories(query))
        : unserved('knowledgeBase.repositories'),
    'newChatMemory.get': ({ folder }, asking) =>
      newChatMemory('newChatMemory.get', folder, asking, (memory) => memory.get(folder)),
    'newChatMemory.set': ({ commandId: _commandId, folder, worktree }, asking) =>
      newChatMemory('newChatMemory.set', folder, asking, (memory) => memory.set(folder, worktree)),
  }
}
