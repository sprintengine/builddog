import { STUDIO_NEW_CHAT_MEMORY_CAPABILITY, type NewChatMemory } from '../../../../packages/studio-protocol/src/public'
import {
  askEnvironment,
  environmentCommandId,
  type EnvironmentAnswer,
  type EnvironmentTarget,
} from './environmentStudio'

// What a project's New chat remembers, asked of the Studio of the machine its
// chats run on (`newChatMemory.*`): the window's own for a chat here, a paired
// desktop's or an SSH machine's for one there. A machine whose Studio predates
// it is answered `new_chat_memory_unsupported`, and New chat opens the switch
// on there, as it always did.

export const NEW_CHAT_MEMORY_UNSUPPORTED = 'new_chat_memory_unsupported'

const unsupported = () => ({ code: NEW_CHAT_MEMORY_UNSUPPORTED, message: NEW_CHAT_MEMORY_UNSUPPORTED })

/** Where the New chat of the project `folder` belongs to there leaves its Worktree switch. */
export function readNewChatMemory(
  target: EnvironmentTarget,
  folder: string,
): Promise<EnvironmentAnswer<NewChatMemory>> {
  return askEnvironment(target, STUDIO_NEW_CHAT_MEMORY_CAPABILITY, unsupported, (client) =>
    client.request('newChatMemory.get', { folder }),
  )
}

/** Remember there where that project's New chat leaves its Worktree switch. */
export function rememberNewChatWorktree(
  target: EnvironmentTarget,
  folder: string,
  worktree: boolean,
): Promise<EnvironmentAnswer<NewChatMemory>> {
  const commandId = environmentCommandId()
  return askEnvironment(
    target,
    STUDIO_NEW_CHAT_MEMORY_CAPABILITY,
    unsupported,
    (client) => client.request('newChatMemory.set', { commandId, folder, worktree }),
    { onlyWhenConnected: true },
  )
}
