import {
  STUDIO_KNOWLEDGE_BASE_CAPABILITY,
  type KnowledgeBaseChoice,
  type KnowledgeBaseChoices,
  type KnowledgeBaseRepository,
  type KnowledgeBaseView,
} from '../../../../packages/studio-protocol/src/public'
import { copy } from '../../../shared/copy'
import {
  askEnvironment,
  environmentCommandId,
  type EnvironmentAnswer,
  type EnvironmentTarget,
} from './environmentStudio'

// A project's knowledge base, asked of the Studio of the machine its chats run
// on (`knowledgeBase.*`): the window's own for a chat here, a paired desktop's
// or an SSH machine's for one there, so a choice is made where it is used. A
// machine whose Studio predates the knowledge base is said so in words.

export type KnowledgeBaseState = KnowledgeBaseView & { choices: KnowledgeBaseChoices }

const unsupported = (name: string) => ({
  code: 'knowledge_base_unsupported',
  message: copy.studio.knowledgeBases.machineNeedsUpdate(name),
})

/** The knowledge base of the project `folder` belongs to there, with what it may be set to. */
export function readKnowledgeBase(
  target: EnvironmentTarget,
  folder: string,
): Promise<EnvironmentAnswer<KnowledgeBaseState>> {
  return askEnvironment(target, STUDIO_KNOWLEDGE_BASE_CAPABILITY, unsupported, (client) =>
    client.request('knowledgeBase.get', { folder }),
  )
}

/** Set that project's knowledge base there, or remove it with null. */
export function setKnowledgeBase(
  target: EnvironmentTarget,
  folder: string,
  choice: KnowledgeBaseChoice | null,
): Promise<EnvironmentAnswer<KnowledgeBaseView>> {
  const commandId = environmentCommandId()
  return askEnvironment(
    target,
    STUDIO_KNOWLEDGE_BASE_CAPABILITY,
    unsupported,
    (client) => client.request('knowledgeBase.set', { commandId, folder, choice }),
    { onlyWhenConnected: true },
  )
}

/** The GitHub repositories that machine's account reaches. */
export function listKnowledgeRepositories(
  target: EnvironmentTarget,
): Promise<EnvironmentAnswer<{ repositories: KnowledgeBaseRepository[]; note?: string }>> {
  return askEnvironment(
    target,
    STUDIO_KNOWLEDGE_BASE_CAPABILITY,
    unsupported,
    (client) => client.request('knowledgeBase.repositories', {}),
    { timeoutMs: 30_000 },
  )
}
