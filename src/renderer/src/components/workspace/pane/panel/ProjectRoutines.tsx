import type { JSX } from 'react'

import type { StudioProjectRoutine } from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { errorMessage } from '../../../../../../shared/errors'
import { showToast } from '../../../../store/toastStore'
import { useMachineManagedPolicy } from '../../../../studio/machineManagedPolicy'
import { projectsApi } from '../../../../studio/projects'
import { schedulesRefusalOf } from '../../../../studio/schedulesPolicy'
import { ScheduleGlyph } from '../../../AppIcons'
import { targetOfProject, type WindowProject } from '../../../projects/projectsModel'
import { RoutineNote, scheduleWords } from '../../../residents/RoutineWhen'
import { OverflowMenu, TruncatedText, useConfirmDialog } from '../../../ui'

// What a project does at set times, in its card: each routine's name and when
// it runs, with a menu to pause or delete it. The project's agent makes and
// changes them when it is asked to, so there is no form here.

const words = copy.projects.routines
const shared = copy.residents

export function ProjectRoutines({ project }: { project: WindowProject }): JSX.Element | null {
  const dialog = useConfirmDialog()
  const routines = project.routines ?? []
  const target = targetOfProject(project)
  const off = schedulesRefusalOf(useMachineManagedPolicy(target.route, target.name))
  if (routines.length === 0) return null

  const attempt = (title: string, work: Promise<unknown>): void => {
    work.catch((error: unknown) => showToast({ tone: 'error', title, description: errorMessage(error) }))
  }
  const remove = async (routine: StudioProjectRoutine): Promise<void> => {
    const sure = await dialog.confirm({
      title: shared.deleteRoutineTitle(routine.title),
      body: shared.deleteRoutineBody(project.name),
      confirmLabel: shared.delete,
      tone: 'danger',
    })
    if (sure) attempt(shared.routineNotDeleted, projectsApi.removeRoutine(target, project.id, routine.id))
  }
  return (
    <section aria-label={words.title} data-project-routines="">
      <h3 className="mb-0.5 text-meta text-[color:var(--text-muted)]">{words.title}</h3>
      {off ? <p className="pl-2 text-meta text-[color:var(--text-muted)]">{off}</p> : null}
      <ul className="flex flex-col">
        {routines.map((routine) => (
          <li key={routine.id} className="flex min-w-0 items-start gap-2.5 py-1 pl-2" data-project-routine={routine.id}>
            <ScheduleGlyph className="icon-sm mt-0.5 shrink-0 text-[color:var(--text-muted)]" />
            <div className="min-w-0 flex-1">
              <TruncatedText as="p" text={routine.title} className="text-body text-[color:var(--text-strong)]" />
              <p className="text-meta text-[color:var(--text-muted)]">{scheduleWords(routine.schedule)}</p>
              <RoutineNote routine={routine} />
            </div>
            {/* A machine that can't be asked now can't be told either. */}
            {project.lastKnown ? null : (
              <OverflowMenu
                ariaLabel={shared.actionsFor(routine.title)}
                items={[
                  ...(off && routine.pausedAt !== null
                    ? []
                    : [
                        {
                          id: 'pause',
                          label: routine.pausedAt === null ? shared.pause : shared.resume,
                          onSelect: () =>
                            attempt(
                              shared.routineNotChanged,
                              projectsApi.pauseRoutine(target, project.id, routine.id, routine.pausedAt === null),
                            ),
                        },
                      ]),
                  { id: 'delete', label: shared.delete, destructive: true, onSelect: () => void remove(routine) },
                ]}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
