import type {
  StudioGrant,
  StudioHandlerOf,
  StudioSchedulesMethod,
  StudioSchedulesMethodMap,
} from '../../../packages/studio-protocol/src/public'
import type {
  StudioSchedulesAnswer,
  StudioSchedulesDomain,
  StudioSchedulesRefusal,
} from '../schedules/schedules-domain'
import type { StudioScheduleFile } from '../../../packages/studio-protocol/src/schedules'
import type { ScheduledAttachmentBytes } from '../../main/scheduled-agents/attachments'
import type { StudioPathPurpose, StudioRequestContext } from './studio-rpc-types'
import { copy } from '../../shared/copy'

// The router's answers to `schedules.*`: each method's call on the Studio's
// scheduled agents, once the router has held the grant to the method's scope.
// A change is carried out once per command id: a retry after a dropped
// connection is answered with the first answer, so a retried Run now starts
// one chat, not two. The preset a schedule may run on is held to the asking
// grant's ceiling, and what starts a schedule (Resume, Run now, Resume all)
// to the folders the asker may name: a paired device starts none in a folder
// Studio does not know, and Resume all, which starts every schedule not
// paused on its own, is refused when one of them is beyond either.

type Asking = { grant: StudioGrant; context: StudioRequestContext }

export type StudioSchedulesHandlers<A extends Asking = Asking> = {
  readonly [M in StudioSchedulesMethod]: StudioHandlerOf<StudioSchedulesMethodMap[M], A>
}

type Code = StudioSchedulesRefusal['code']
type Answer<R, C extends Code = Code> = { ok: true; result: R } | { ok: false; error: { code: C; message: string } }

export type StudioSchedulesHandlerOptions<A extends Asking = Asking> = {
  /** The schedules; without them every method is answered `unavailable`. */
  schedules?: StudioSchedulesDomain
  /** The first answer to a method's command id, for every retry of it; new work otherwise. */
  kept<R, C extends Code>(
    method: StudioSchedulesMethod,
    asking: A,
    commandId: string,
    work: () => Promise<Answer<R, C>>,
  ): Promise<Answer<R, C | 'unavailable'>>
  /** Whether the asker may name this folder to read or write there: any, for an owner's own connection; otherwise one Studio knows for it. */
  mayName(folder: string, asking: A, purpose: StudioPathPurpose): Promise<boolean>
  /**
   * The asker's finished uploads (`uploads.*`) that a schedule keeps, spent
   * under its command id, and settled once the schedule is saved or not.
   * Absent, a schedule takes none.
   */
  uploads?: {
    spend(
      asking: A,
      uploadIds: string[],
      commandId: string,
    ): { ok: true; files: ScheduledAttachmentBytes[] } | { ok: false; message: string }
    settle(asking: A, commandId: string, kept: boolean): void
    discard(asking: A, uploadIds: string[]): void
  }
}

const unserved = (method: StudioSchedulesMethod) =>
  ({
    ok: false,
    error: { code: 'unavailable', message: copy.server.rpc.studioSchedules.thisBuildDogDoesNotServe(method) },
  }) as const

const uploadIdsOf = (files: readonly StudioScheduleFile[] | undefined) =>
  (files ?? []).flatMap((file) => ('uploadId' in file ? [file.uploadId] : []))

function answer<T, R, C extends Code>(outcome: StudioSchedulesAnswer<T, C>, shape: (value: T) => R): Answer<R, C> {
  return outcome.ok
    ? { ok: true, result: shape(outcome.value) }
    : { ok: false, error: { code: outcome.code, message: outcome.message } }
}

export function createStudioSchedulesHandlers<A extends Asking>(
  options: StudioSchedulesHandlerOptions<A>,
): StudioSchedulesHandlers<A> {
  const { schedules } = options
  const schedule = <T>(value: T) => ({ schedule: value })
  const refusal = (message: string) => ({ ok: false as const, error: { code: 'invalid_params' as const, message } })
  // A write that carries pictures or files: its uploads are spent as the work
  // runs, and settled by how it went. A retry answered from the first try's
  // answer never runs the work, and the uploads it carried are given back.
  const withUploads = async <R, C extends Code>(
    method: 'schedules.create' | 'schedules.update',
    asking: A,
    commandId: string,
    uploadIds: string[],
    work: (files: ScheduledAttachmentBytes[]) => Promise<Answer<R, C>>,
  ): Promise<Answer<R, C | 'invalid_params' | 'unavailable'>> => {
    let ran = false
    const answered = await options.kept<R, C | 'invalid_params'>(method, asking, commandId, async () => {
      ran = true
      if (uploadIds.length === 0) return work([])
      const uploads = options.uploads
      if (!uploads) return refusal(copy.server.rpc.studioSchedules.thisBuildDogCannotTake)
      const spent = uploads.spend(asking, uploadIds, commandId)
      if (!spent.ok) return refusal(spent.message)
      let kept = false
      try {
        const done = await work(spent.files)
        kept = done.ok
        return done
      } finally {
        uploads.settle(asking, commandId, kept)
      }
    })
    if (!ran && uploadIds.length > 0) options.uploads?.discard(asking, uploadIds)
    return answered
  }
  // The first of these schedules in a folder the asker may not name, as a refusal; null when there is none.
  const beyondReach = async (ids: readonly string[] | 'running', asking: A) => {
    const all = schedules?.list().schedules ?? []
    const starting =
      ids === 'running'
        ? all.filter((agent) => agent.pausedAt === undefined)
        : all.filter((agent) => ids.includes(agent.id))
    for (const agent of starting)
      if (!(await options.mayName(agent.folderPath, asking, 'write')))
        return {
          ok: false as const,
          error: {
            code: 'invalid_params' as const,
            message: copy.server.rpc.studioSchedules.runsInAFolderThis(agent.name || agent.id),
          },
        }
    return null
  }
  return {
    'schedules.list': () => (schedules ? { ok: true, result: schedules.list() } : unserved('schedules.list')),
    'schedules.create': ({ commandId, attachments, ...draft }, asking) => {
      if (!schedules) return unserved('schedules.create')
      // A new schedule has nothing kept yet to name by id.
      if (attachments?.some((file) => 'id' in file)) return refusal(copy.server.rpc.studioSchedules.aNewScheduleKeepsNo)
      return withUploads('schedules.create', asking, commandId, uploadIdsOf(attachments), async (files) =>
        answer(await schedules.create(draft, asking.grant.ceiling, files), schedule),
      )
    },
    'schedules.update': ({ commandId, attachments, ...change }, asking) => {
      if (!schedules) return unserved('schedules.update')
      const keep = (attachments ?? []).flatMap((file) => ('id' in file ? [file.id] : []))
      return withUploads('schedules.update', asking, commandId, uploadIdsOf(attachments), async (files) =>
        answer(
          await schedules.update(
            change,
            asking.grant.ceiling,
            attachments === undefined ? undefined : { keep, add: files },
          ),
          schedule,
        ),
      )
    },
    'schedules.pause': ({ commandId, id }, asking) =>
      schedules
        ? options.kept('schedules.pause', asking, commandId, async () => answer(await schedules.pause(id), schedule))
        : unserved('schedules.pause'),
    'schedules.resume': ({ commandId, id }, asking) =>
      schedules
        ? options.kept(
            'schedules.resume',
            asking,
            commandId,
            async () =>
              (await beyondReach([id], asking)) ?? answer(await schedules.resume(id, asking.grant.ceiling), schedule),
          )
        : unserved('schedules.resume'),
    'schedules.runNow': ({ commandId, id }, asking) =>
      schedules
        ? options.kept(
            'schedules.runNow',
            asking,
            commandId,
            async () =>
              (await beyondReach([id], asking)) ??
              answer(await schedules.runNow(id, asking.grant.ceiling), (ran) => ran),
          )
        : unserved('schedules.runNow'),
    'schedules.delete': ({ commandId, id }, asking) =>
      schedules
        ? options.kept('schedules.delete', asking, commandId, async () =>
            answer(await schedules.remove(id), (gone) => gone),
          )
        : unserved('schedules.delete'),
    'schedules.markSeen': ({ commandId, id }, asking) =>
      schedules
        ? options.kept('schedules.markSeen', asking, commandId, async () =>
            answer(await schedules.markSeen(id), schedule),
          )
        : unserved('schedules.markSeen'),
    'schedules.pauseAll': ({ commandId, until }, asking) =>
      schedules
        ? options.kept('schedules.pauseAll', asking, commandId, async () =>
            answer(await schedules.pauseAll(until), (paused) => paused),
          )
        : unserved('schedules.pauseAll'),
    'schedules.resumeAll': ({ commandId }, asking) =>
      schedules
        ? options.kept(
            'schedules.resumeAll',
            asking,
            commandId,
            async () =>
              (await beyondReach('running', asking)) ??
              answer(await schedules.resumeAll(asking.grant.ceiling), (resumed) => resumed),
          )
        : unserved('schedules.resumeAll'),
  }
}
