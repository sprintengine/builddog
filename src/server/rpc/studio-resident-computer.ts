import type {
  ComputerDestination,
  ComputerFrame,
  ComputerInput,
  ComputerView,
  StudioResidentComputerMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { familyOf, type FamilyHandlers, type KeepAnswer, type StudioAsking } from './studio-rpc-answers'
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

export function createStudioResidentComputerHandlers(
  computer: StudioResidentComputer | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioResidentComputerMethodMap> {
  const { ask, change, read } = familyOf(() => computer, kept)
  const watcher = ({ context }: StudioAsking): ComputerWatcher => ({ connectionId: context.connectionId })

  return {
    'resident.chat': ({ commandId, ...params }, asking) =>
      change('resident.chat', asking, commandId, (shared) => shared.chat(params)),
    'resident.forget': ({ commandId, id }, asking) =>
      change('resident.forget', asking, commandId, (shared) => shared.forget(id)),
    'computer.state': ({ resident }, asking) =>
      ask('computer.state', (shared) => shared.view(resident, watcher(asking))),
    'computer.take': ({ resident }, asking) => ask('computer.take', (shared) => shared.take(resident, watcher(asking))),
    'computer.handBack': ({ resident }, asking) =>
      ask('computer.handBack', (shared) => shared.handBack(resident, watcher(asking))),
    'computer.input': ({ resident, events }, asking) =>
      ask('computer.input', (shared) => shared.input(resident, events, watcher(asking))),
    'computer.navigate': ({ resident, to }, asking) =>
      ask('computer.navigate', (shared) => shared.navigate(resident, to, watcher(asking))),
    'computer.frameSeen': ({ resident, seq }, asking) =>
      read('computer.frameSeen', (shared) => {
        shared.frameSeen(resident, seq, watcher(asking))
        return {}
      }),
    'computer.close': ({ commandId }, asking) =>
      change('computer.close', asking, commandId, (shared) => shared.close()),
  }
}
