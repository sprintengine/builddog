import type { StudioErrorCode, StudioSchedulesMethodMap } from '../../../packages/studio-protocol/src/public'
import type {
  StudioSchedulesAnswer,
  StudioSchedulesDomain,
  StudioSchedulesRefusal,
} from '../schedules/schedules-domain'
import type { StudioScheduleFile } from '../../../packages/studio-protocol/src/schedules'
import type { ScheduledAttachmentBytes } from '../../main/scheduled-agents/attachments'
import { copy } from '../../shared/copy'
import {
  familyOf,
  ok,
  outcome,
  refuse,
  type Answered,
  type FamilyHandlers,
  type KeepAnswer,
  type MayName,
  type StudioAsking,
} from './studio-rpc-answers'

// The router's answers to `schedules.*`: each method's call on the Studio's
// scheduled agents, once the router has held the grant to the method's scope.
// A change is carried out once per command id: a retry after a dropped
// connection is answered with the first answer, so a retried Run now starts
// one chat, not two. The preset a schedule may run on is held to the asking
// grant's ceiling, and what starts a schedule (Resume, Run now, Resume all)
// to the folders the asker may name: a paired device starts none in a folder
// Studio does not know, and Resume all, which starts every schedule not
// paused on its own, is refused when one of them is beyond either.

export type StudioSchedulesHandlerOptions = {
  /** The schedules; without them every method is answered `unavailable`. */
  schedules?: StudioSchedulesDomain
  kept: KeepAnswer
  mayName: MayName
  /**
   * The asker's finished uploads (`uploads.*`) that a schedule keeps, spent
   * under its command id, and settled once the schedule is saved or not.
   * Absent, a schedule takes none.
   */
  uploads?: {
    spend(
      asking: StudioAsking,
      uploadIds: string[],
      commandId: string,
    ): { ok: true; files: ScheduledAttachmentBytes[] } | { ok: false; message: string }
    settle(asking: StudioAsking, commandId: string, kept: boolean): void
    discard(asking: StudioAsking, uploadIds: string[]): void
  }
}

const uploadIdsOf = (files: readonly StudioScheduleFile[] | undefined) =>
  (files ?? []).flatMap((file) => ('uploadId' in file ? [file.uploadId] : []))

export function createStudioSchedulesHandlers(
  options: StudioSchedulesHandlerOptions,
): FamilyHandlers<StudioSchedulesMethodMap> {
  const { schedules } = options
  const { read, ask, change } = familyOf(() => schedules, options.kept)
  const schedule = <T, C extends StudioSchedulesRefusal['code']>(done: StudioSchedulesAnswer<T, C>) => {
    const answer = outcome(done)
    return answer.ok ? ok({ schedule: answer.result }) : answer
  }
  // A write that carries pictures or files: its uploads are spent as the work
  // runs, and settled by how it went. A retry answered from the first try's
  // answer never runs the work, and the uploads it carried are given back.
  const withUploads = async <R, C extends StudioErrorCode>(
    method: 'schedules.create' | 'schedules.update',
    asking: StudioAsking,
    commandId: string,
    uploadIds: string[],
    work: (files: ScheduledAttachmentBytes[]) => Promise<Answered<R, C>>,
  ) => {
    let ran = false
    const answered = await options.kept(
      method,
      asking,
      commandId,
      async (): Promise<Answered<R, C | 'invalid_params'>> => {
        ran = true
        if (uploadIds.length === 0) return work([])
        const uploads = options.uploads
        if (!uploads) return refuse('invalid_params', copy.server.rpc.studioSchedules.thisBuildDogCannotTake)
        const spent = uploads.spend(asking, uploadIds, commandId)
        if (!spent.ok) return refuse('invalid_params', spent.message)
        let kept = false
        try {
          const done = await work(spent.files)
          kept = done.ok
          return done
        } finally {
          uploads.settle(asking, commandId, kept)
        }
      },
    )
    if (!ran && uploadIds.length > 0) options.uploads?.discard(asking, uploadIds)
    return answered
  }
  // The first of these schedules in a folder the asker may not name, as a refusal; null when there is none.
  const beyondReach = async (ids: readonly string[] | 'running', asking: StudioAsking) => {
    const all = schedules?.list().schedules ?? []
    const starting =
      ids === 'running'
        ? all.filter((agent) => agent.pausedAt === undefined)
        : all.filter((agent) => ids.includes(agent.id))
    for (const agent of starting)
      if (!(await options.mayName(agent.folderPath, asking, 'write')))
        return refuse('invalid_params', copy.server.rpc.studioSchedules.runsInAFolderThis(agent.name || agent.id))
    return null
  }
  return {
    'schedules.list': () => read('schedules.list', (all) => all.list()),
    'schedules.create': ({ commandId, attachments, ...draft }, asking) =>
      ask('schedules.create', async (all) => {
        // A new schedule has nothing kept yet to name by id.
        if (attachments?.some((file) => 'id' in file))
          return refuse('invalid_params', copy.server.rpc.studioSchedules.aNewScheduleKeepsNo)
        return withUploads('schedules.create', asking, commandId, uploadIdsOf(attachments), async (files) =>
          schedule(await all.create(draft, asking.grant.ceiling, files)),
        )
      }),
    'schedules.update': ({ commandId, attachments, ...edit }, asking) =>
      ask('schedules.update', (all) => {
        const keep = (attachments ?? []).flatMap((file) => ('id' in file ? [file.id] : []))
        return withUploads('schedules.update', asking, commandId, uploadIdsOf(attachments), async (files) =>
          schedule(
            await all.update(edit, asking.grant.ceiling, attachments === undefined ? undefined : { keep, add: files }),
          ),
        )
      }),
    'schedules.pause': ({ commandId, id }, asking) =>
      change('schedules.pause', asking, commandId, async (all) => schedule(await all.pause(id))),
    'schedules.resume': ({ commandId, id }, asking) =>
      change(
        'schedules.resume',
        asking,
        commandId,
        async (all) => (await beyondReach([id], asking)) ?? schedule(await all.resume(id, asking.grant.ceiling)),
      ),
    'schedules.runNow': ({ commandId, id }, asking) =>
      change(
        'schedules.runNow',
        asking,
        commandId,
        async (all) => (await beyondReach([id], asking)) ?? outcome(await all.runNow(id, asking.grant.ceiling)),
      ),
    'schedules.delete': ({ commandId, id }, asking) =>
      change('schedules.delete', asking, commandId, async (all) => outcome(await all.remove(id))),
    'schedules.markSeen': ({ commandId, id }, asking) =>
      change('schedules.markSeen', asking, commandId, async (all) => schedule(await all.markSeen(id))),
    'schedules.pauseAll': ({ commandId, until }, asking) =>
      change('schedules.pauseAll', asking, commandId, async (all) => outcome(await all.pauseAll(until))),
    'schedules.resumeAll': ({ commandId }, asking) =>
      change(
        'schedules.resumeAll',
        asking,
        commandId,
        async (all) => (await beyondReach('running', asking)) ?? outcome(await all.resumeAll(asking.grant.ceiling)),
      ),
  }
}
