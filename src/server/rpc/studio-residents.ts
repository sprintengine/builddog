import type {
  Resident,
  ResidentComputerCheck,
  ResidentRoutine,
  ResidentsSnapshot,
  StudioResidentsMethod,
  StudioResidentsMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { familyOf, type Answered, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to `residents`: the person's long-lived agents, as the
// desktop's server keeps them (docs/design/long-lived-agents.md). Each command
// is carried out once per command id.

/** A command's answer from what carries it out: the result, or why not in words that the person reads. */
export type ResidentAnswer<R> = Answered<R, 'not_found' | 'conflict' | 'unavailable' | 'invalid_params'>

type Params<M extends StudioResidentsMethod> = Omit<StudioResidentsMethodMap[M]['params'], 'commandId'>
type Nothing = Record<string, never>

/**
 * The person's long-lived agents. While they are off or a policy does not
 * allow them, the snapshot says so and names nobody, and every command is
 * refused `unavailable`.
 */
export type StudioResidents = {
  snapshot(): ResidentsSnapshot
  /** Hear the whole snapshot after every change. Answers how to stop. */
  onChanged(listener: (snapshot: ResidentsSnapshot) => void): () => void
  create(params: Params<'residents.create'>): Promise<ResidentAnswer<{ resident: Resident }>>
  update(params: Params<'residents.update'>): Promise<ResidentAnswer<{ resident: Resident }>>
  delete(id: string): Promise<ResidentAnswer<Nothing>>
  open(id: string): Promise<ResidentAnswer<{ resident: Resident }>>
  seen(id: string): Promise<ResidentAnswer<Nothing>>
  saveRoutine(params: Params<'residents.routine.save'>): Promise<ResidentAnswer<{ routine: ResidentRoutine }>>
  pauseRoutine(id: string, paused: boolean): Promise<ResidentAnswer<{ routine: ResidentRoutine }>>
  runRoutine(id: string): Promise<ResidentAnswer<Nothing>>
  deleteRoutine(id: string): Promise<ResidentAnswer<Nothing>>
  /** What the person typed for a key that it waits for. */
  saveKey(id: string, name: string, value: string): Promise<ResidentAnswer<Nothing>>
  /** Turn down a key that it waits for, or forget one that it holds. */
  forgetKey(id: string, name: string): Promise<ResidentAnswer<Nothing>>
  /** Let it write to a chat with full access that it asked about. */
  allowChat(id: string, chat: string): Promise<ResidentAnswer<Nothing>>
  /** Say no to that, or take a yes back. */
  forbidChat(id: string, chat: string): Promise<ResidentAnswer<Nothing>>
  /** Whether the computer that they share could run now. */
  checkComputer(): Promise<ResidentComputerCheck>
  deleteComputer(): Promise<ResidentAnswer<Nothing>>
}

export function createStudioResidentsHandlers(
  residents: StudioResidents | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioResidentsMethodMap> {
  const { read, change } = familyOf(() => residents, kept)

  return {
    'residents.list': () => read('residents.list', (all) => all.snapshot()),
    'residents.create': ({ commandId, ...params }, asking) =>
      change('residents.create', asking, commandId, (all) => all.create(params)),
    'residents.update': ({ commandId, ...params }, asking) =>
      change('residents.update', asking, commandId, (all) => all.update(params)),
    'residents.delete': ({ commandId, id }, asking) =>
      change('residents.delete', asking, commandId, (all) => all.delete(id)),
    'residents.open': ({ commandId, id }, asking) => change('residents.open', asking, commandId, (all) => all.open(id)),
    'residents.seen': ({ commandId, id }, asking) => change('residents.seen', asking, commandId, (all) => all.seen(id)),
    'residents.routine.save': ({ commandId, ...params }, asking) =>
      change('residents.routine.save', asking, commandId, (all) => all.saveRoutine(params)),
    'residents.routine.pause': ({ commandId, id, paused }, asking) =>
      change('residents.routine.pause', asking, commandId, (all) => all.pauseRoutine(id, paused)),
    'residents.routine.run': ({ commandId, id }, asking) =>
      change('residents.routine.run', asking, commandId, (all) => all.runRoutine(id)),
    'residents.routine.delete': ({ commandId, id }, asking) =>
      change('residents.routine.delete', asking, commandId, (all) => all.deleteRoutine(id)),
    'residents.key.save': ({ commandId, id, name, value }, asking) =>
      change('residents.key.save', asking, commandId, (all) => all.saveKey(id, name, value)),
    'residents.key.forget': ({ commandId, id, name }, asking) =>
      change('residents.key.forget', asking, commandId, (all) => all.forgetKey(id, name)),
    'residents.chat.allow': ({ commandId, id, chat }, asking) =>
      change('residents.chat.allow', asking, commandId, (all) => all.allowChat(id, chat)),
    'residents.chat.forbid': ({ commandId, id, chat }, asking) =>
      change('residents.chat.forbid', asking, commandId, (all) => all.forbidChat(id, chat)),
    'residents.computer.check': () => read('residents.computer.check', (all) => all.checkComputer()),
    'residents.computer.delete': ({ commandId }, asking) =>
      change('residents.computer.delete', asking, commandId, (all) => all.deleteComputer()),
  }
}
