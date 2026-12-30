import { studioParams, studioParamsRefused as refuse, type StudioMethodTable, type StudioParsed } from './contract.js'
import { STUDIO_CHAT_TRANSFER_CAPABILITY } from './handshake.js'

// A chat that goes on on another machine: its conversation, its branch with
// the commits that no remote has, and its uncommitted work.
//
// Studios do not know each other, so the client carries it. It asks the chat's
// Studio to let the chat go (`begin`), reads what that Studio packed
// (`read`), hands it to the other one (`receive`) and has the chat made there
// (`arrive`). Then it tells the first Studio where the chat went (`finish`),
// or that it stays after all (`cancel`). From `begin` on the chat takes no
// messages where it was, so it never goes on in two places.
//
// A transfer has one id through all of it. Each step can be asked again after
// a dropped connection: a chat that is already on its way keeps its id, the
// bytes go on from where they stopped, and a transfer that has arrived
// answers with the chat that it made.
//
// All of it is the owner's: it reads a project's code out of one machine and
// writes a worktree and runs an agent on another.

/** How many bytes one `read` answers and one `receive` takes, before base64. */
export const STUDIO_CHAT_TRANSFER_CHUNK_BYTES = 512 * 1024
/** The most that one transfer may weigh, packed. */
export const STUDIO_CHAT_TRANSFER_MAX_BYTES = 200 * 1024 * 1024
/** How long a client waits on a step that packs or unpacks the work: git may fetch, and check out a large project. */
export const STUDIO_CHAT_TRANSFER_ANSWER_MS = 10 * 60_000

/** The machine that a chat went to, or came from, and the chat there once it is known. */
export type StudioChatTransferPlace = {
  environmentId: string
  /** What the person calls the machine. */
  name: string
  workspaceId?: string
  agentId?: string
}

/**
 * The chat that a transfer made. `branch` is null when the work arrived on no
 * branch. `missingFiles` names the files attached to its messages that did not
 * come along: one that was gone, that is no regular file, or that was too large.
 * `missingArtifacts` has the titles of the artifacts that were too large to come
 * along, and `missingSurfaces` the ids of the surfaces that its agent drew and
 * that were too large. `missingPullRequests` names the pull requests that could not be linked
 * to the chat there (`owner/name#12`), because another chat there has them. Each
 * is left out when there are none.
 */
export type StudioChatTransferArrival = {
  workspaceId: string
  agentId: string
  branch: string | null
  missingFiles?: string[]
  missingArtifacts?: string[]
  missingSurfaces?: string[]
  missingPullRequests?: string[]
}

type Step = { transferId: string; commandId: string }

export type StudioChatTransferMethodMap = {
  /**
   * Let the chat go to `to`: its session ends, it takes no more messages here,
   * and its conversation and work are packed. Refused `busy` while its agent
   * works or asks something, so that a client can ask again until it is done,
   * and `conflict` for a chat that cannot move, in words. `name` is what this
   * machine is called, for the other one to say where the chat came from.
   * `again` says that this move was begun before, so the other machine may have
   * the chat already: it is asked (`check`) before the chat is given back.
   */
  'chatTransfer.begin': {
    params: { commandId: string; workspaceId: string; agentId: string; to: StudioChatTransferPlace }
    result: { transferId: string; bytes: number; cli: string; name: string; again: boolean }
    errors: 'not_found' | 'conflict'
  }
  /** The packed bytes from `offset`, at most `STUDIO_CHAT_TRANSFER_CHUNK_BYTES`. */
  'chatTransfer.read': {
    params: { transferId: string; offset: number }
    result: { dataBase64: string }
    errors: 'not_found'
  }
  /** The chat went on at `to`, which names it: it is settled here, and links there. */
  'chatTransfer.finish': {
    params: Step & { to: StudioChatTransferPlace }
    result: Record<string, never>
    errors: 'not_found'
  }
  /** The chat stays: it takes messages here again. */
  'chatTransfer.cancel': {
    params: { commandId: string; workspaceId: string; agentId: string }
    result: Record<string, never>
    errors: 'not_found' | 'conflict'
  }
  /**
   * What this Studio knows of a transfer on its way here: the chat that it
   * made, when it arrived already, or why it cannot take one that runs `cli`.
   * One that is arriving is waited for. `name` is what this machine is called.
   */
  'chatTransfer.check': {
    params: { transferId: string; cli?: string }
    result: { arrived: StudioChatTransferArrival | null; refused?: string; name: string }
  }
  /**
   * Bytes of a transfer. Answers how many are held now, which is where the
   * next ones start; bytes that do not start there are not taken.
   */
  'chatTransfer.receive': {
    params: Step & { offset: number; dataBase64: string }
    result: { received: number }
  }
  /**
   * Make the chat from the `bytes` received, in the repository of
   * `workspaceId`'s project: a worktree with the work as it was, the
   * conversation, and an agent that carries on. A failure leaves nothing.
   */
  'chatTransfer.arrive': {
    params: Step & { bytes: number; workspaceId: string; from: StudioChatTransferPlace }
    result: StudioChatTransferArrival
    errors: 'not_found' | 'conflict'
  }
}

export type StudioChatTransferMethod = keyof StudioChatTransferMethodMap

const OWNER = "It carries a project's code between the owner's machines and starts an agent with it."
/** A transfer's id is a file's name on both machines. */
const TRANSFER_ID = /^[0-9a-f-]{36}$/

const text = (value: unknown, max = 200): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max
const size = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= STUDIO_CHAT_TRANSFER_MAX_BYTES

function place(value: unknown): StudioChatTransferPlace | null {
  if (!value || typeof value !== 'object') return null
  const { environmentId, name, workspaceId, agentId } = value as Record<string, unknown>
  if (!text(environmentId) || !text(name)) return null
  return {
    environmentId,
    name,
    ...(text(workspaceId) ? { workspaceId } : {}),
    ...(text(agentId) ? { agentId } : {}),
  }
}

/** Params read member by member: each reader answers its members, or null when they are not in shape. */
function members<P extends object>(
  shape: string,
  read: (value: Record<string, unknown>) => P | null,
): (value: Record<string, unknown>) => StudioParsed<P> {
  return (value) => {
    const params = read(value)
    return params ? studioParams(params) : refuse(shape)
  }
}

const step = (value: Record<string, unknown>): Step | null =>
  text(value.commandId) && typeof value.transferId === 'string' && TRANSFER_ID.test(value.transferId)
    ? { transferId: value.transferId, commandId: value.commandId }
    : null

const sends = {
  scope: 'conversation:operate',
  mutation: true,
  capability: STUDIO_CHAT_TRANSFER_CAPABILITY,
  owner: OWNER,
} as const
const takes = { ...sends, scope: 'conversation:create' } as const

export const STUDIO_CHAT_TRANSFER_METHODS: StudioMethodTable<StudioChatTransferMethodMap> = {
  'chatTransfer.begin': {
    ...sends,
    params: members('{ commandId, workspaceId, agentId, to: { environmentId, name } }', (value) => {
      const to = place(value.to)
      return text(value.commandId) && text(value.workspaceId) && text(value.agentId) && to
        ? { commandId: value.commandId, workspaceId: value.workspaceId, agentId: value.agentId, to }
        : null
    }),
  },
  'chatTransfer.read': {
    ...sends,
    mutation: false,
    params: members('{ transferId, offset }', (value) =>
      typeof value.transferId === 'string' && TRANSFER_ID.test(value.transferId) && size(value.offset)
        ? { transferId: value.transferId, offset: value.offset }
        : null,
    ),
  },
  'chatTransfer.finish': {
    ...sends,
    params: members('{ transferId, commandId, to: { environmentId, name, workspaceId, agentId } }', (value) => {
      const at = step(value)
      const to = place(value.to)
      return at && to ? { ...at, to } : null
    }),
  },
  'chatTransfer.cancel': {
    ...sends,
    params: members('{ commandId, workspaceId, agentId }', (value) =>
      text(value.commandId) && text(value.workspaceId) && text(value.agentId)
        ? { commandId: value.commandId, workspaceId: value.workspaceId, agentId: value.agentId }
        : null,
    ),
  },
  'chatTransfer.check': {
    ...takes,
    mutation: false,
    params: members('{ transferId, cli? }', (value) =>
      typeof value.transferId === 'string' && TRANSFER_ID.test(value.transferId)
        ? { transferId: value.transferId, ...(text(value.cli) ? { cli: value.cli } : {}) }
        : null,
    ),
  },
  'chatTransfer.receive': {
    ...takes,
    params: members('{ transferId, commandId, offset, dataBase64 }', (value) => {
      const at = step(value)
      return at && size(value.offset) && text(value.dataBase64, Math.ceil(STUDIO_CHAT_TRANSFER_CHUNK_BYTES / 3) * 4)
        ? { ...at, offset: value.offset, dataBase64: value.dataBase64 }
        : null
    }),
  },
  'chatTransfer.arrive': {
    ...takes,
    params: members('{ transferId, commandId, bytes, workspaceId, from: { environmentId, name } }', (value) => {
      const at = step(value)
      const from = place(value.from)
      return at && size(value.bytes) && text(value.workspaceId) && from
        ? { ...at, bytes: value.bytes, workspaceId: value.workspaceId, from }
        : null
    }),
  },
}
