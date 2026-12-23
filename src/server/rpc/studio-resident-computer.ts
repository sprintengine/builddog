import type {
  ComputerDestination,
  ComputerFrame,
  ComputerInput,
  ComputerView,
  StudioGrant,
  StudioHandlerOf,
  StudioResidentComputerMethod,
  StudioResidentComputerMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { ResidentAnswer } from './studio-residents'

// The router's answers to `resident-computer`, on the server in the long-lived
// agents' container: their chats, and the browser that a client watches and
// takes control of (docs/design/long-lived-agents.md).

/** The connection that watches or has control. Control ends when it closes. */
export type ComputerWatcher = { connectionId: string }

type Nothing = Record<string, never>

export type StudioResidentComputer = {
  chat(
    params: Omit<StudioResidentComputerMethodMap['resident.chat']['params'], 'commandId'>,
  ): Promise<ResidentAnswer<StudioResidentComputerMethodMap['resident.chat']['result']>>
  forget(id: string): Promise<ResidentAnswer<Nothing>>
  view(resident: string, watcher: ComputerWatcher): Promise<ResidentAnswer<ComputerView>>
  take(resident: string, watcher: ComputerWatcher): Promise<ResidentAnswer<ComputerView>>
  handBack(resident: string, watcher: ComputerWatcher): Promise<ResidentAnswer<ComputerView>>
  input(resident: string, events: readonly ComputerInput[], watcher: ComputerWatcher): Promise<ResidentAnswer<Nothing>>
  navigate(resident: string, to: ComputerDestination, watcher: ComputerWatcher): Promise<ResidentAnswer<ComputerView>>
  frameSeen(resident: string, seq: number, watcher: ComputerWatcher): void
  /** Close the browser cleanly, so that it writes its logins. */
  close(): Promise<ResidentAnswer<Nothing>>
  /** Hear the view as this watcher sees it, now and after every change. Answers how to stop. */
  followView(resident: string, watcher: ComputerWatcher, deliver: (view: ComputerView) => void): () => void
  /** Receive pictures, the newest only, each once the last was seen. Answers how to stop. */
  followFrames(
    params: { resident: string; maxWidth: number },
    watcher: ComputerWatcher,
    deliver: (frame: ComputerFrame) => void,
  ): () => void
  /** A connection closed: what it had control of goes back to the agent. */
  connectionClosed(connectionId: string): void
}

type Asking = { grant: StudioGrant; context: { connectionId: string } }

export type StudioResidentComputerHandlers<A extends Asking = Asking> = {
  readonly [M in StudioResidentComputerMethod]: StudioHandlerOf<StudioResidentComputerMethodMap[M], A>
}

export type StudioResidentComputerHandlerOptions<A extends Asking = Asking> = {
  /** Without it every method is answered `unavailable`. */
  computer?: StudioResidentComputer
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R>(
    method: StudioResidentComputerMethod,
    asking: A,
    commandId: string,
    work: () => Promise<ResidentAnswer<R>>,
  ): Promise<ResidentAnswer<R>>
}

export function createStudioResidentComputerHandlers<A extends Asking>(
  options: StudioResidentComputerHandlerOptions<A>,
): StudioResidentComputerHandlers<A> {
  const run = async <R>(
    method: StudioResidentComputerMethod,
    work: (computer: StudioResidentComputer) => Promise<ResidentAnswer<R>>,
  ): Promise<ResidentAnswer<R>> =>
    options.computer
      ? work(options.computer)
      : {
          ok: false,
          error: { code: 'unavailable', message: copy.server.rpc.studioFileViews.thisBuildDogDoesNotServe(method) },
        }
  const watcher = ({ context }: A): ComputerWatcher => ({ connectionId: context.connectionId })

  return {
    'resident.chat': ({ commandId, ...params }, asking) =>
      run('resident.chat', (computer) => options.kept('resident.chat', asking, commandId, () => computer.chat(params))),
    'resident.forget': ({ commandId, id }, asking) =>
      run('resident.forget', (computer) =>
        options.kept('resident.forget', asking, commandId, () => computer.forget(id)),
      ),
    'computer.state': ({ resident }, asking) =>
      run('computer.state', (computer) => computer.view(resident, watcher(asking))),
    'computer.take': ({ resident }, asking) =>
      run('computer.take', (computer) => computer.take(resident, watcher(asking))),
    'computer.handBack': ({ resident }, asking) =>
      run('computer.handBack', (computer) => computer.handBack(resident, watcher(asking))),
    'computer.input': ({ resident, events }, asking) =>
      run('computer.input', (computer) => computer.input(resident, events, watcher(asking))),
    'computer.navigate': ({ resident, to }, asking) =>
      run('computer.navigate', (computer) => computer.navigate(resident, to, watcher(asking))),
    'computer.frameSeen': ({ resident, seq }, asking) =>
      run('computer.frameSeen', async (computer) => {
        computer.frameSeen(resident, seq, watcher(asking))
        return { ok: true, result: {} }
      }),
    'computer.close': ({ commandId }, asking) =>
      run('computer.close', (computer) => options.kept('computer.close', asking, commandId, () => computer.close())),
  }
}
