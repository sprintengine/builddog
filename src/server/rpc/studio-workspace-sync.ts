import type {
  StudioGrant,
  StudioHandlerOf,
  StudioWorkspaceSyncMethod,
  StudioWorkspaceSyncMethodMap,
} from '../../../packages/studio-protocol/src/public'
import type { StudioRequestContext } from './studio-rpc-types'
import type { StudioWorkspaceSync } from '../workspaces/studio-workspace-sync'
import { copy } from '../../shared/copy'

// The router's answers to the desktop's own windows' registry methods, once it
// has held the grant (an owner's alone). A change is carried out once per
// command id. One rule the web tab's IPC tunnel kept comes with them: what
// only a desktop window knows (its Settled chats settings, its module chats'
// run states) is not taken from a browser, whose settings start at the
// defaults and which loads no module, so its push is answered and not
// applied, as the web build's stand-ins did. Every owner's client names any
// folder and starts a chat with no project, wherever it connects from.

type Asking = { grant: StudioGrant; context: StudioRequestContext }

export type StudioWorkspaceSyncHandlers<A extends Asking = Asking> = {
  readonly [M in StudioWorkspaceSyncMethod]: StudioHandlerOf<StudioWorkspaceSyncMethodMap[M], A>
}

type Answer<R> =
  { ok: true; result: R } | { ok: false; error: { code: 'invalid_params' | 'unavailable'; message: string } }

export type StudioWorkspaceSyncHandlerOptions<A extends Asking = Asking> = {
  /** The registry; without it every method is answered `unavailable`. */
  sync?: StudioWorkspaceSync
  /** The first answer to a method's command id, for every retry of it; new work otherwise. */
  kept<R>(
    method: StudioWorkspaceSyncMethod,
    asking: A,
    commandId: string,
    work: () => Promise<Answer<R>>,
  ): Promise<Answer<R> | { ok: false; error: { code: 'unavailable'; message: string } }>
}

const unserved = (method: StudioWorkspaceSyncMethod) =>
  ({
    ok: false,
    error: { code: 'unavailable', message: copy.server.rpc.studioWorkspaceSync.thisBuildDogDoesNotServe(method) },
  }) as const
const ok = <R>(result: R): Answer<R> => ({ ok: true, result })

export function createStudioWorkspaceSyncHandlers<A extends Asking>(
  options: StudioWorkspaceSyncHandlerOptions<A>,
): StudioWorkspaceSyncHandlers<A> {
  const { sync } = options
  const write = <R>(method: StudioWorkspaceSyncMethod, asking: A, commandId: string, work: () => Promise<Answer<R>>) =>
    sync ? options.kept(method, asking, commandId, work) : Promise.resolve(unserved(method))
  return {
    'workspaceSync.snapshot': async () => (sync ? ok(sync.snapshot()) : unserved('workspaceSync.snapshot')),
    'workspaceSync.eventsAfter': async ({ sequence }) =>
      sync ? ok({ events: sync.eventsAfter(sequence) }) : unserved('workspaceSync.eventsAfter'),
    'workspaceSync.dispatch': ({ commandId, windowId, command }, asking) =>
      write('workspaceSync.dispatch', asking, commandId, async () => ok(await sync!.dispatch(command, windowId))),
    'workspaceSync.setSettledChatsSettings': ({ commandId, settings }, asking) =>
      write('workspaceSync.setSettledChatsSettings', asking, commandId, async () => {
        if (!asking.context.browser) sync!.setSettledChatsSettings(settings)
        return ok({})
      }),
    'workspaceSync.setModuleRunStates': ({ commandId, states }, asking) =>
      write('workspaceSync.setModuleRunStates', asking, commandId, async () => {
        if (!asking.context.browser) sync!.setModuleRunStates(states)
        return ok({})
      }),
    'workspaceSync.setShownChats': ({ commandId, workspaceIds }, asking) =>
      write('workspaceSync.setShownChats', asking, commandId, async () => {
        sync!.setShownChats(asking.context.connectionId, workspaceIds)
        return ok({})
      }),
    'workspaceBackup.read': async () => (sync ? ok(await sync.backupRead()) : unserved('workspaceBackup.read')),
    'workspaceBackup.write': ({ commandId, payload }, asking) =>
      write('workspaceBackup.write', asking, commandId, async () => ok(await sync!.backupWrite(payload))),
    'projectlessChats.root': async () =>
      sync ? ok({ path: await sync.projectlessRoot() }) : unserved('projectlessChats.root'),
    'projectlessChats.createFolder': ({ commandId, prompt }, asking) =>
      write('projectlessChats.createFolder', asking, commandId, async () =>
        ok({ path: await sync!.createProjectlessFolder(prompt ?? null) }),
      ),
  }
}
