import type { StudioChatStoresMethodMap } from '../../../packages/studio-protocol/src/public'
import type { StudioChatStores } from '../chat-stores/chat-stores-domain'
import { familyOf, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to `usageLimits.*`, `usageLimitResumes.*`,
// `scheduledMessages.*`, `usage.report`, `usage.rows` and `conversationImport.*`: each
// method's store call, once the router has held the grant to the method's
// scope (and the report and the import to an owner). A change is carried out
// once per command id: a retry after a dropped connection is answered with
// the first answer, and a held message is held under the command it came in
// on, so the same ask holds it once even across a restart.

export function createStudioChatStoresHandlers(
  stores: StudioChatStores | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioChatStoresMethodMap> {
  const { read, command } = familyOf(() => stores, kept)
  return {
    'usageLimits.get': () => read('usageLimits.get', (all) => all.usageLimits()),
    'usageLimitResumes.get': () => read('usageLimitResumes.get', (all) => all.usageLimitResumes()),
    'usageLimitResumes.update': ({ commandId, action, ...chat }, asking) =>
      command('usageLimitResumes.update', asking, commandId, (all) =>
        all.updateUsageLimitResume({ kind: action, ...chat }),
      ),
    'usageLimitResumes.setAuto': ({ commandId, enabled }, asking) =>
      command('usageLimitResumes.setAuto', asking, commandId, (all) =>
        all.updateUsageLimitResume({ kind: 'auto', enabled }),
      ),
    'usage.report': (request) => read('usage.report', (all) => all.usageReport(request)),
    'usage.rows': (args) => read('usage.rows', (all) => all.usageRows(args)),
    'conversationImport.scan': () => read('conversationImport.scan', (all) => all.scanImports()),
    'conversationImport.import': ({ commandId, sessions }, asking) =>
      command('conversationImport.import', asking, commandId, (all) => all.importConversations({ sessions })),
  }
}
