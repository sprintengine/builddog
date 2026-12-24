import type {
  StudioChatTransferMethod,
  StudioChatTransferMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { ChatTransferDomain } from '../chat-transfer/chat-transfer-domain'

// The router's answers to `chatTransfer.*`. The domain makes each step safe to
// ask again by the transfer's own id, so its answers are not kept by command
// id: a `begin` refused as busy is asked again until the agent is done.

type Asking = { grant: StudioGrant }

export type StudioChatTransferHandlers<A extends Asking = Asking> = {
  readonly [M in StudioChatTransferMethod]: StudioHandlerOf<StudioChatTransferMethodMap[M], A>
}

type Outcome<R, C extends string> = { ok: true; value: R } | { ok: false; code: C; message: string }

export function createStudioChatTransferHandlers<A extends Asking>(options: {
  transfers?: ChatTransferDomain
}): StudioChatTransferHandlers<A> {
  async function answer<R, C extends string>(work: (transfers: ChatTransferDomain) => Promise<Outcome<R, C>>) {
    if (!options.transfers)
      return { ok: false, error: { code: 'unavailable', message: copy.server.chatTransfer.notServed } } as const
    const done = await work(options.transfers)
    return done.ok
      ? ({ ok: true, result: done.value } as const)
      : ({ ok: false, error: { code: done.code, message: done.message } } as const)
  }
  return {
    'chatTransfer.begin': ({ workspaceId, agentId, to }) => answer((all) => all.begin({ workspaceId, agentId }, to)),
    'chatTransfer.read': ({ transferId, offset }) => answer((all) => all.read(transferId, offset)),
    'chatTransfer.finish': ({ transferId, to }) => answer((all) => all.finish(transferId, to)),
    'chatTransfer.cancel': ({ workspaceId, agentId }) => answer((all) => all.cancel({ workspaceId, agentId })),
    'chatTransfer.check': ({ transferId, cli }) =>
      answer(
        async (all) =>
          ({ ok: true, value: await all.check(transferId, cli) }) as Outcome<
            Awaited<ReturnType<ChatTransferDomain['check']>>,
            never
          >,
      ),
    'chatTransfer.receive': ({ transferId, offset, dataBase64 }) =>
      answer((all) => all.receive(transferId, offset, Buffer.from(dataBase64, 'base64'))),
    'chatTransfer.arrive': ({ transferId, bytes, workspaceId, from }) =>
      answer((all) => all.arrive({ transferId, bytes, workspaceId, from })),
  }
}
