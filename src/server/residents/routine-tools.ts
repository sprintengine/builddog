import { toolResult, type ToolCall, type ToolDefinition } from '../../../packages/client-runtime/src/public'
import {
  RESIDENT_ROUTINE_PROMPT_MAX_CHARS,
  RESIDENT_ROUTINE_TITLE_MAX_CHARS,
  type ResidentRoutine,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { ResidentAnswer, StudioResidents } from '../rpc/studio-residents'

// The tools that a long-lived agent keeps its own routines with. The desktop
// defines and runs them, because it holds the routines and the clock, and
// offers them to the server in the agents' container.
//
// Whose routines they are comes from the calling chat, which that server
// proved, and never from anything that the agent passes. Another agent's
// routine is answered as one that does not exist.

export const ROUTINE_TOOLSET = 'routine'

export type RoutineToolsDeps = Pick<StudioResidents, 'saveRoutine' | 'pauseRoutine' | 'deleteRoutine'> & {
  /** The agent whose chat this is, or null for any other chat. */
  residentOf(chat: NonNullable<ToolCall['conversation']>): Promise<string | null>
  routinesOf(residentId: string): ResidentRoutine[]
}

const said = (routine: ResidentRoutine) => ({
  id: routine.id,
  title: routine.title,
  prompt: routine.prompt,
  ...routine.schedule,
  paused: routine.pausedAt !== null,
  nextRun: routine.nextAt === null ? null : new Date(routine.nextAt).toISOString(),
  lastRun: routine.lastRun && { ...routine.lastRun, at: new Date(routine.lastRun.at).toISOString() },
})
const success = (value: Record<string, unknown>) => toolResult.text(JSON.stringify(value, null, 2), value)
const line = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

const ID = { type: 'string', description: 'The routine, by the id that routine.list gives.' }

export function routineTools(deps: RoutineToolsDeps): ToolDefinition[] {
  const words = copy.server.residents
  const own =
    (run: (residentId: string, input: Record<string, unknown>) => Promise<ReturnType<typeof success>>) =>
    async (input: Record<string, unknown>, call: ToolCall) => {
      const residentId = call.conversation ? await deps.residentOf(call.conversation) : null
      return residentId ? run(residentId, input) : toolResult.error('not_allowed', words.onlyAnAgentsOwnChat)
    }
  /** Do something to the routine that `id` names, when it is the caller's. */
  const onOwn = (
    act: (routine: ResidentRoutine, input: Record<string, unknown>) => Promise<ReturnType<typeof success>>,
  ) =>
    own(async (residentId, input) => {
      const routine = deps.routinesOf(residentId).find((each) => each.id === input.id)
      return routine ? act(routine, input) : toolResult.error('not_found', words.noSuchRoutine)
    })
  const answered = <R>(answer: ResidentAnswer<R>, value: (result: R) => Record<string, unknown>) =>
    answer.ok ? success(value(answer.result)) : toolResult.error(answer.error.code, answer.error.message)

  return [
    {
      name: 'list',
      description: 'List your own routines: what each one does, when it runs next and how its last run went.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      mutates: false,
      handler: own(async (residentId) => success({ routines: deps.routinesOf(residentId).map(said) })),
    },
    {
      name: 'save',
      description:
        'Make a routine of your own, or change the one that id names. At each time you are woken with the prompt as a ' +
        'message in your chat. Times are at least 5 minutes apart. A time that passes while the person’s computer is ' +
        'off runs once when it is back.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { ...ID, description: 'The routine to change. Leave it out to make a new one.' },
          title: { type: 'string', maxLength: RESIDENT_ROUTINE_TITLE_MAX_CHARS, description: 'A few words.' },
          prompt: {
            type: 'string',
            maxLength: RESIDENT_ROUTINE_PROMPT_MAX_CHARS,
            description: 'What to do each time, written so that it can be followed on its own.',
          },
          cron: { type: 'string', description: 'Five-field cron, such as "0 9 * * 1-5" for weekdays at 9:00.' },
          timezone: {
            type: 'string',
            description:
              'The IANA time zone that the cron is read in. Left out, it is the zone of the person’s computer.',
          },
        },
        required: ['title', 'prompt', 'cron'],
        additionalProperties: false,
      },
      handler: own(async (residentId, input) => {
        const { id, title, prompt, cron, timezone } = input
        if (
          !line(title, RESIDENT_ROUTINE_TITLE_MAX_CHARS) ||
          !line(prompt, RESIDENT_ROUTINE_PROMPT_MAX_CHARS) ||
          !line(cron, 500) ||
          (id !== undefined && typeof id !== 'string') ||
          (timezone !== undefined && typeof timezone !== 'string')
        )
          return toolResult.error('invalid_params', words.routineNeeds)
        const before = id === undefined ? null : deps.routinesOf(residentId).find((each) => each.id === id)
        if (before === undefined) return toolResult.error('not_found', words.noSuchRoutine)
        const zone = timezone?.trim() || before?.schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
        return answered(
          await deps.saveRoutine({
            ...(before ? { id: before.id } : {}),
            residentId,
            title: title.trim(),
            prompt,
            schedule: { cron, timezone: zone },
          }),
          ({ routine }) => ({ routine: said(routine) }),
        )
      }),
    },
    {
      name: 'pause',
      description:
        'Pause one of your own routines, or resume it. The times that pass while it is paused are not made up.',
      inputSchema: {
        type: 'object',
        properties: { id: ID, paused: { type: 'boolean', description: 'False resumes it.' } },
        required: ['id', 'paused'],
        additionalProperties: false,
      },
      handler: onOwn(async (routine, input) =>
        typeof input.paused === 'boolean'
          ? answered(await deps.pauseRoutine(routine.id, input.paused), (result) => ({ routine: said(result.routine) }))
          : toolResult.error('invalid_params', words.pausedNeeds),
      ),
    },
    {
      name: 'delete',
      description: 'Delete one of your own routines.',
      inputSchema: { type: 'object', properties: { id: ID }, required: ['id'], additionalProperties: false },
      handler: onOwn(async (routine) =>
        answered(await deps.deleteRoutine(routine.id), () => ({ deleted: routine.id })),
      ),
    },
  ]
}
