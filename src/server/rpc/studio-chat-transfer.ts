import type { StudioChatTransferMethodMap, StudioErrorCode } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { ChatTransferDomain } from '../chat-transfer/chat-transfer-domain'
import { outcome, refuse, type FamilyHandlers } from './studio-rpc-answers'

// The router's answers to `chatTransfer.*`. The domain makes each step safe to
// ask again by the transfer's own id, so its answers are not kept by command
// id: a `begin` refused as busy is asked again until the agent is done.

export function createStudioChatTransferHandlers(
  transfers: ChatTransferDomain | undefined,
): FamilyHandlers<StudioChatTransferMethodMap> {
  const answer = async <R, C extends StudioErrorCode>(
    work: (transfers: ChatTransferDomain) => Promise<{ ok: true; value: R } | { ok: false; code: C; message: string }>,
  ) => (transfers ? outcome(await work(transfers)) : refuse('unavailable', copy.server.chatTransfer.notServed))
  return {
    'chatTransfer.begin': ({ workspaceId, agentId, to }) => answer((all) => all.begin({ workspaceId, agentId }, to)),
    'chatTransfer.read': ({ transferId, offset }) => answer((all) => all.read(transferId, offset)),
    'chatTransfer.finish': ({ transferId, to }) => answer((all) => all.finish(transferId, to)),
    'chatTransfer.cancel': ({ workspaceId, agentId }) => answer((all) => all.cancel({ workspaceId, agentId })),
    'chatTransfer.check': ({ transferId, cli }) =>
      answer(async (all) => ({ ok: true, value: await all.check(transferId, cli) })),
    'chatTransfer.receive': ({ transferId, offset, dataBase64 }) =>
      answer((all) => all.receive(transferId, offset, Buffer.from(dataBase64, 'base64'))),
    'chatTransfer.arrive': ({ transferId, bytes, workspaceId, from }) =>
      answer((all) => all.arrive({ transferId, bytes, workspaceId, from })),
  }
}
