import {
  STUDIO_CHAT_TRANSFER_ANSWER_MS,
  type StudioChatTransferArrival,
  type StudioChatTransferPlace,
} from '../protocol.js'
import type { StudioClient } from '../rpc/client.js'
import { StudioError, errorText } from '../rpc/errors.js'

// Carrying a chat from one machine to another (`chatTransfer.*`). The two
// machines do not know each other, so the client reads the chat from one and
// hands it to the other. The desktop, the browser tab and the phone all carry
// it with this.
//
// The rule that everything here keeps: the chat goes on in one place. It is
// given back to its first machine only when the other one is known not to have
// it. When nobody can tell, it stays locked, and `keepChat` or another
// `carryChat` settles it later. The one exception is a person who says to keep
// it (`keepChat`) while the other machine cannot be asked: the answer then
// says that the chat may be in both places.

/** One machine of a move: how the person calls it, and a way to ask it. */
export type ChatTransferSide = {
  place: StudioChatTransferPlace
  /** Rejects with a `StudioError`, also when the machine did not answer within `timeoutMs`. */
  ask<T>(work: (client: StudioClient) => Promise<T>, timeoutMs: number): Promise<T>
}

export type ChatTransferProgress =
  /** The agent is still working, or something waits on it: `message` says which. */
  | { stage: 'waiting'; message: string }
  | { stage: 'packing' }
  | { stage: 'sending'; sent: number; total: number }
  | { stage: 'arriving' }

export type ChatTransferResult =
  | { ok: true; arrival: StudioChatTransferArrival }
  | {
      ok: false
      /** The chat takes messages where it was, as far as this move goes. False when it may still be locked there by it. */
      stayed: boolean
      /** The person called it off. */
      cancelled: boolean
      message: string
      /**
       * Set by `keepChat` when the other machine could not be asked, so it may
       * have the chat too. The client tells the person.
       */
      mayBeInBoth?: true
    }

export type ChatTransferOptions = {
  chat: { workspaceId: string; agentId: string }
  source: ChatTransferSide
  destination: ChatTransferSide
  /** A new id for each command, as every mutation carries. */
  commandId: () => string
}

export type CarryChatOptions = ChatTransferOptions & {
  /** A workspace on the destination, in the project that the chat goes to. */
  project: string
  onProgress?: (progress: ChatTransferProgress) => void
  /** Calls the move off, up to the moment that the other machine starts to make the chat. */
  signal?: AbortSignal
  /** Waits between tries (tests). */
  wait?: (ms: number) => Promise<void>
}

const ASK_MS = 60_000
const RETRY_MS = 3_000
/** How long a machine that does not answer is asked again, and at most how often. */
const PATIENCE_MS = 2 * 60_000
const TRIES = 30

/**
 * What asking again can change: the machine did not answer, or the connection
 * dropped. Every step may be asked twice, one with an unknown outcome included.
 */
const PASSING: ReadonlySet<string> = new Set([
  'unavailable',
  'timeout',
  'disconnected',
  'closed',
  'offline',
  'unknown_outcome',
])

const codeOf = (error: unknown) => (error instanceof StudioError ? error.code : null)
const passing = (error: unknown) =>
  error instanceof StudioError && (PASSING.has(error.code) || error.retryAfterMs !== undefined)

class CalledOff extends Error {}

/** Move a chat to another machine. Asked again after a failure, it goes on with the same move. */
export async function carryChat(options: CarryChatOptions): Promise<ChatTransferResult> {
  const { chat, source, destination, commandId, signal } = options
  const report = options.onProgress ?? (() => undefined)
  const wait = options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const goOn = () => {
    if (signal?.aborted) throw new CalledOff()
  }
  /** Ask until it is answered, while only the connection is in the way. */
  const steady = async <T>(ask: () => Promise<T>): Promise<T> => {
    let failingSince = 0
    for (let tries = 1; ; tries++) {
      try {
        return await ask()
      } catch (error) {
        failingSince ||= Date.now()
        if (!passing(error) || tries >= TRIES || Date.now() - failingSince > PATIENCE_MS) throw error
        await wait(RETRY_MS)
      }
    }
  }

  let transferId: string
  /** What each machine calls itself: one of them may be "this computer" to whoever asks. */
  let cameFrom = source.place
  let wentTo = destination.place
  let arrival: StudioChatTransferArrival | null = null
  /** The first machine let the chat go, or was asked to and its answer was lost. */
  let mayBeLocked = false
  /** The other machine is known not to have the chat, so the first one can have it back. */
  let notThere = false
  try {
    const begun = await begin()
    transferId = begun.transferId
    mayBeLocked = true
    notThere = !begun.again
    cameFrom = { ...source.place, name: begun.name }
    const known = await steady(() =>
      destination.ask((client) => client.rpc['chatTransfer.check']({ transferId, cli: begun.cli }), ASK_MS),
    )
    arrival = known.arrived
    notThere = !arrival
    wentTo = { ...destination.place, name: known.name }
    if (!arrival) {
      if (known.refused) throw new StudioError('conflict', known.refused)
      await send(begun.bytes)
      goOn()
      report({ stage: 'arriving' })
      arrival = await arrive(begun.bytes)
    }
  } catch (error) {
    if (error instanceof Unsettled) return { ok: false, stayed: false, cancelled: false, message: error.message }
    const cancelled = error instanceof CalledOff
    const message = cancelled ? '' : errorText(error)
    // A move that was refused locked nothing, or the chat was locked by an
    // earlier one, which the other machine has to be asked about first.
    if (!notThere) return { ok: false, stayed: !mayBeLocked, cancelled, message }
    const stayed = await steady(() => cancel(options)).then(
      () => true,
      () => false,
    )
    return { ok: false, stayed, cancelled, message }
  }
  await steady(() => finish(options, transferId, wentTo, arrival!)).catch(() => undefined)
  // The chat is on the other machine whatever the first one answered. One that
  // did not hear so stays locked, and hears it when the move is tried again.
  return { ok: true, arrival }

  async function begin() {
    report({ stage: 'packing' })
    for (;;) {
      goOn()
      try {
        return await steady(() => {
          goOn()
          return source
            .ask(
              (client) => client.rpc['chatTransfer.begin']({ commandId: commandId(), ...chat, to: destination.place }),
              STUDIO_CHAT_TRANSFER_ANSWER_MS,
            )
            .catch((error: unknown) => {
              mayBeLocked ||= passing(error)
              throw error
            })
        })
      } catch (error) {
        if (codeOf(error) !== 'busy') throw error
        mayBeLocked = false
        report({ stage: 'waiting', message: errorText(error) })
        await wait(RETRY_MS)
      }
    }
  }

  async function send(total: number) {
    let sent = 0
    while (sent < total) {
      goOn()
      report({ stage: 'sending', sent, total })
      const offset = sent
      const { dataBase64 } = await steady(() =>
        source.ask((client) => client.rpc['chatTransfer.read']({ transferId, offset }), ASK_MS),
      )
      const { received } = await steady(() =>
        destination.ask(
          (client) => client.rpc['chatTransfer.receive']({ transferId, commandId: commandId(), offset, dataBase64 }),
          ASK_MS,
        ),
      )
      sent = received
    }
    report({ stage: 'sending', sent: total, total })
  }

  async function arrive(bytes: number): Promise<StudioChatTransferArrival> {
    try {
      // A second ask joins the first one there, and is answered with the same chat.
      return await steady(() =>
        destination.ask(
          (client) =>
            client.rpc['chatTransfer.arrive']({
              transferId,
              commandId: commandId(),
              bytes,
              workspaceId: options.project,
              from: cameFrom,
            }),
          STUDIO_CHAT_TRANSFER_ANSWER_MS,
        ),
      )
    } catch (error) {
      // An answer in words says that no chat was made. No answer says nothing.
      if (passing(error)) throw new Unsettled(errorText(error))
      throw error
    }
  }
}

/** The other machine may have the chat, so the first one cannot have it back yet. */
class Unsettled extends Error {}

/**
 * Settle a move that was cut short, so that the chat stays where it was. When
 * the other machine turns out to have the chat, it is there instead, and the
 * answer names it. When it cannot be asked, the chat is given back all the
 * same, because the person said to keep it here, and the answer says that the
 * other machine may have it too (`mayBeInBoth`).
 */
export async function keepChat(options: ChatTransferOptions & { transferId: string }): Promise<ChatTransferResult> {
  const { destination, transferId } = options
  const known = await destination
    .ask((client) => client.rpc['chatTransfer.check']({ transferId }), STUDIO_CHAT_TRANSFER_ANSWER_MS)
    .catch(() => null)
  const arrival = known?.arrived
  try {
    if (known && arrival) {
      await finish(options, transferId, { ...destination.place, name: known.name }, arrival)
      return { ok: true, arrival }
    }
    await cancel(options)
    return { ok: false, stayed: true, cancelled: true, message: '', ...(known ? {} : { mayBeInBoth: true as const }) }
  } catch (error) {
    return { ok: false, stayed: false, cancelled: false, message: errorText(error) }
  }
}

function cancel({ chat, source, commandId }: ChatTransferOptions) {
  return source.ask((client) => client.rpc['chatTransfer.cancel']({ commandId: commandId(), ...chat }), ASK_MS)
}

function finish(
  { source, commandId }: ChatTransferOptions,
  transferId: string,
  place: StudioChatTransferPlace,
  arrival: StudioChatTransferArrival,
) {
  const to = { ...place, workspaceId: arrival.workspaceId, agentId: arrival.agentId }
  return source.ask((client) => client.rpc['chatTransfer.finish']({ transferId, commandId: commandId(), to }), ASK_MS)
}
