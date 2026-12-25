import type {
  AutomationServerStatus,
  McpHttpCreateResult,
  McpHttpStatus,
  StudioAccessMethodMap,
  StudioLocalAppOfferInput,
  StudioLocalAppOfferView,
  StudioLocalAppsStatus,
  StudioLocalAppToolReach,
} from '../../../packages/studio-protocol/src/public'
import { familyOf, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to the access family (`gateway.status`, `mcpHttp.*`,
// `localApps.*`): each method's domain call, once the router has held the
// grant to an owner's connection, and the window-only ones to Studio's own
// desktop windows (the method table says which, and why). What is left here
// is the family's own rule: a command is carried out once per command id, a
// retry answered with the first answer, so a retried mint is not a second
// token or code.

/** Who may reach this Studio's agents from this machine, as the gateway and the owner socket hold it. */
export type StudioAccessDomain = {
  gatewayStatus(): AutomationServerStatus
  mcpHttpStatus(): McpHttpStatus
  createMcpHttp(name: string): Promise<McpHttpCreateResult>
  revokeMcpHttp(id: string): Promise<McpHttpStatus>
  localApps: {
    status(): StudioLocalAppsStatus
    offer(input: StudioLocalAppOfferInput): StudioLocalAppOfferView
    cancelOffer(id: string): StudioLocalAppsStatus
    revoke(id: string): Promise<StudioLocalAppsStatus>
    setReach(id: string, reach: StudioLocalAppToolReach): StudioLocalAppsStatus
    /** Every change to the paired apps, the codes waiting and who is connected. */
    onChanged(listener: (status: StudioLocalAppsStatus) => void): () => void
  }
}

export function createStudioAccessHandlers(
  access: StudioAccessDomain | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioAccessMethodMap> {
  const { read, command } = familyOf(() => access, kept)
  return {
    'gateway.status': () => read('gateway.status', (domain) => domain.gatewayStatus()),
    'mcpHttp.status': () => read('mcpHttp.status', (domain) => domain.mcpHttpStatus()),
    'mcpHttp.create': ({ commandId, name }, asking) =>
      command('mcpHttp.create', asking, commandId, (domain) => domain.createMcpHttp(name)),
    'mcpHttp.revoke': ({ commandId, id }, asking) =>
      command('mcpHttp.revoke', asking, commandId, (domain) => domain.revokeMcpHttp(id)),
    'localApps.status': () => read('localApps.status', (domain) => domain.localApps.status()),
    'localApps.offer': ({ commandId, input }, asking) =>
      command('localApps.offer', asking, commandId, (domain) => domain.localApps.offer(input)),
    'localApps.cancelOffer': ({ commandId, id }, asking) =>
      command('localApps.cancelOffer', asking, commandId, (domain) => domain.localApps.cancelOffer(id)),
    'localApps.revoke': ({ commandId, id }, asking) =>
      command('localApps.revoke', asking, commandId, (domain) => domain.localApps.revoke(id)),
    'localApps.setReach': ({ commandId, id, reach }, asking) =>
      command('localApps.setReach', asking, commandId, (domain) => domain.localApps.setReach(id, reach)),
  }
}
