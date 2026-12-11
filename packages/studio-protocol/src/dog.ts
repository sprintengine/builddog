import { studioParams, studioParamsRefused as refuse, type StudioMethodTable } from './contract.js'
import { STUDIO_DOG_CAPABILITY } from './handshake.js'

// Dog, the app's orchestrator: a chat of the Studio's own, with a fixed
// prompt, his notes, and the BuildDog MCP connection, which can see and run
// the person's agents. The chat lives on the Studio that runs it, which
// remembers it by the mark on its agent's record, so every window of the
// owner's (the desktop's own, a paired desktop's, a web tab) opens the same
// chat after a restart.
//
// His settings ride in the launch settings (`AgentLaunchSettings.dog`),
// because the Studio reads them with no window open: the model his chat starts
// on, the size above which his chat compacts before its cache goes cold, and
// what he may do without asking. The Studio holds him to them where his tool
// calls are handled, not only in his prompt.

/**
 * Dog's settings. Each member is null until someone chooses, and then reads as
 * its default (`src/shared/dog.ts`).
 */
export type DogSettings = {
  /**
   * The CLI and model his chat starts on; null for the default, chosen when the
   * chat is made. An empty `model` is the CLI's own default.
   */
  model: { cli: string; model: string } | null
  /** Compact his idle chat before its cache expires once it is larger than this many tokens. */
  compactFloorTokens: number | null
  /** Start agents and chats without asking. */
  startAgents: boolean | null
  /** Send messages to other chats without asking. */
  messageChats: boolean | null
  /** Stop other chats' turns, and put chats away, without asking. */
  stopChats: boolean | null
  /** Merge pull requests without asking. */
  mergePullRequests: boolean | null
}

/** Where Dog's chat is on the Studio that answered, and whether this call made it. */
export type DogChat = { workspaceId: string; agentId: string; created: boolean }

export type StudioDogMethodMap = {
  /**
   * Dog's chat: the one this Studio keeps, or a new one made the first time
   * (and again after his chat was deleted). Refused `unavailable` in words
   * when it cannot be made, for instance with no agent CLI to run it.
   */
  'dog.chat': { params: { commandId: string }; result: DogChat }
}

export type StudioDogMethod = keyof StudioDogMethodMap

const DOG_OWNER =
  "Dog sees and runs the owner's agents, sends to their chats and may merge their pull requests, so only the owner opens him."

export const STUDIO_DOG_METHODS: StudioMethodTable<StudioDogMethodMap> = {
  'dog.chat': {
    scope: 'conversation:create',
    mutation: true,
    capability: STUDIO_DOG_CAPABILITY,
    owner: DOG_OWNER,
    params: (value) =>
      typeof value.commandId === 'string' && value.commandId.length > 0 && value.commandId.length <= 200
        ? studioParams({ commandId: value.commandId })
        : refuse('"commandId" must be a string of 1 to 200 characters.'),
  },
}
