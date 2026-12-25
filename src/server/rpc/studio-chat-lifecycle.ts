import type {
  StudioChatLifecycleMethod,
  StudioChatLifecycleMethodMap,
} from '../../../packages/studio-protocol/src/public'
import type {
  StudioChatLifecycleAnswer,
  StudioChatLifecycleDomain,
  StudioChatLifecycleRefusal,
} from '../chat-lifecycle/chat-lifecycle-domain'
import {
  familyOf,
  outcome,
  unserved,
  type FamilyHandlers,
  type KeepAnswer,
  type StudioAsking,
} from './studio-rpc-answers'

// The router's answers to `chat-lifecycle`: each method's call on the chat's
// record, by its workspace, once the router has held the grant to the
// method's scope. A chat the Studio has no record of is `not_found`. A change is carried out once per command id: a retry
// after a dropped connection is answered with the first answer, so a mark
// retried after another device changed the chat does not undo that change.

export function createStudioChatLifecycleHandlers(
  /** The chats' records; without them every method is answered `unavailable`. */
  lifecycle: StudioChatLifecycleDomain | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioChatLifecycleMethodMap> {
  const { read, ask } = familyOf(() => lifecycle, kept)

  /** A change to one chat, carried out once per command id. */
  const change = <R, C extends StudioChatLifecycleRefusal['code']>(
    method: StudioChatLifecycleMethod,
    asking: StudioAsking,
    params: { workspaceId: string; commandId: string },
    work: (
      lifecycle: StudioChatLifecycleDomain,
      workspaceId: string,
      byOwner: boolean,
    ) => Promise<StudioChatLifecycleAnswer<R, C>>,
  ) =>
    ask(method, (records) =>
      kept(method, asking, params.commandId, async () =>
        outcome(await work(records, params.workspaceId, asking.grant.owner)),
      ),
    )

  return {
    'conversation.markUnread': (params, asking) =>
      change('conversation.markUnread', asking, params, (done, id, owner) => done.markUnread(id, owner)),
    'conversation.snooze': (params, asking) =>
      change('conversation.snooze', asking, params, (done, id, owner) =>
        done.snooze(id, params.until, owner, params.seen),
      ),
    'conversation.highlight': ({ starred, color, ...params }, asking) =>
      change('conversation.highlight', asking, params, (done, id, owner) =>
        done.highlight(
          id,
          { ...(starred === undefined ? {} : { starred }), ...(color === undefined ? {} : { color }) },
          owner,
        ),
      ),
    'conversation.setAutoSettle': (params, asking) =>
      change('conversation.setAutoSettle', asking, params, (done, id, owner) =>
        done.setAutoSettle(id, params.enabled, owner),
      ),
    'conversation.setAutoCompact': (params, asking) =>
      change('conversation.setAutoCompact', asking, params, (done, id, owner) =>
        done.setAutoCompact(id, params.enabled, owner),
      ),
    'conversation.rename': (params, asking) =>
      change('conversation.rename', asking, params, (done, id, owner) => done.rename(id, params.name, owner)),
    'conversation.regenerateTitle': (params, asking) => {
      const regenerateTitle = lifecycle?.regenerateTitle
      if (!regenerateTitle) return unserved('conversation.regenerateTitle')
      return change('conversation.regenerateTitle', asking, params, (_done, id, owner) => regenerateTitle(id, owner))
    },
    'conversation.move': (params, asking) => {
      const move = lifecycle?.move
      if (!move) return unserved('conversation.move')
      return change('conversation.move', asking, params, (_done, id, owner) => move(id, params.folder, owner))
    },
    'conversation.delete': (params, asking) =>
      change('conversation.delete', asking, params, (done, id, owner) => done.delete(id, owner)),
    'conversation.deletePlan': ({ workspaceId }) =>
      ask('conversation.deletePlan', async (records) => outcome(await records.deletePlan(workspaceId))),
    'conversation.searchChats': ({ query }) =>
      read('conversation.searchChats', (records) => records.searchChats(query)),
  }
}
