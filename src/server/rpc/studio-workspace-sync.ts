import type { StudioWorkspaceSyncMethodMap } from '../../../packages/studio-protocol/src/public'
import type { StudioWorkspaceSync } from '../workspaces/studio-workspace-sync'
import { familyOf, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to the desktop's own windows' registry methods, once it
// has held the grant (an owner's alone). A change is carried out once per
// command id. One rule the web tab's IPC tunnel kept comes with them: what
// only a desktop window knows (its Settled chats settings, its module chats'
// run states) is not taken from a browser, whose settings start at the
// defaults and which loads no module, so its push is answered and not
// applied, as the web build's stand-ins did. Every owner's client names any
// folder and starts a chat with no project, wherever it connects from.

export function createStudioWorkspaceSyncHandlers(
  sync: StudioWorkspaceSync | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioWorkspaceSyncMethodMap> {
  const { read, command } = familyOf(() => sync, kept)
  return {
    'workspaceSync.snapshot': () => read('workspaceSync.snapshot', (registry) => registry.snapshot()),
    'workspaceSync.eventsAfter': ({ sequence }) =>
      read('workspaceSync.eventsAfter', (registry) => ({ events: registry.eventsAfter(sequence) })),
    'workspaceSync.dispatch': ({ commandId, windowId, command: change }, asking) =>
      command('workspaceSync.dispatch', asking, commandId, (registry) => registry.dispatch(change, windowId)),
    'workspaceSync.setSettledChatsSettings': ({ commandId, settings }, asking) =>
      command('workspaceSync.setSettledChatsSettings', asking, commandId, (registry) => {
        if (!asking.context.browser) registry.setSettledChatsSettings(settings)
        return {}
      }),
    'workspaceSync.setModuleRunStates': ({ commandId, states }, asking) =>
      command('workspaceSync.setModuleRunStates', asking, commandId, (registry) => {
        if (!asking.context.browser) registry.setModuleRunStates(states)
        return {}
      }),
    'workspaceSync.setShownChats': ({ commandId, desktop, workspaceIds }, asking) =>
      command('workspaceSync.setShownChats', asking, commandId, (registry) => {
        registry.setShownChats(desktop, workspaceIds)
        return {}
      }),
    'workspaceBackup.read': () => read('workspaceBackup.read', (registry) => registry.backupRead()),
    'workspaceBackup.write': ({ commandId, payload }, asking) =>
      command('workspaceBackup.write', asking, commandId, (registry) => registry.backupWrite(payload)),
    'projectlessChats.root': () =>
      read('projectlessChats.root', async (registry) => ({ path: await registry.projectlessRoot() })),
    'projectlessChats.createFolder': ({ commandId, prompt }, asking) =>
      command('projectlessChats.createFolder', asking, commandId, async (registry) => ({
        path: await registry.createProjectlessFolder(prompt ?? null),
      })),
  }
}
