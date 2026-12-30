import { useState, type JSX } from 'react'

import {
  RESIDENT_ROUTINE_PROMPT_MAX_CHARS,
  RESIDENT_ROUTINE_TITLE_MAX_CHARS,
  type ResidentRoutine,
} from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { showToast } from '../../store/toastStore'
import { useMachineManagedPolicy } from '../../studio/machineManagedPolicy'
import { residentsApi } from '../../studio/residents'
import { schedulesRefusalOf } from '../../studio/schedulesPolicy'
import {
  InlineNotice,
  Input,
  OutlineButton,
  OverflowMenu,
  PrimaryButton,
  RowButton,
  Textarea,
  useConfirmDialog,
} from '../ui'
import { localTimeZone } from '../workspace/agentComposer/schedule/scheduleEditor'
import { ScheduleEditor } from '../workspace/agentComposer/schedule/SchedulePicker'
import { residentProblem } from './ResidentBrowser'
import { RoutineNote, scheduleWords } from './RoutineWhen'

const words = copy.residents
const EVERY_MORNING = '0 8 * * *'

// An agent's routines: what wakes it, and when. Pressing one changes it, and
// its menu runs, pauses or deletes it.
export function ResidentRoutines({
  desktop,
  resident,
  routines,
}: {
  desktop: EnvironmentTarget
  resident: { id: string; name: string }
  routines: readonly ResidentRoutine[]
}): JSX.Element {
  const [editing, setEditing] = useState<ResidentRoutine | 'new' | null>(null)
  const dialog = useConfirmDialog()
  // That desktop's policy lets nothing run at a set time: the saved ones stay, and can be paused or deleted.
  const off = schedulesRefusalOf(useMachineManagedPolicy(desktop.route, desktop.name))

  if (editing)
    return (
      <RoutineEditor
        desktop={desktop}
        residentId={resident.id}
        {...(editing === 'new' ? {} : { routine: editing })}
        onDone={() => setEditing(null)}
      />
    )

  const attempt = (title: string, work: Promise<unknown>): void => {
    work.catch((error: unknown) => residentProblem(title, error))
  }
  const remove = async (routine: ResidentRoutine): Promise<void> => {
    const sure = await dialog.confirm({
      title: words.deleteRoutineTitle(routine.title),
      body: words.deleteRoutineBody(resident.name),
      confirmLabel: words.delete,
      tone: 'danger',
    })
    if (sure) attempt(words.routineNotDeleted, residentsApi.removeRoutine(desktop, routine.id))
  }
  return (
    <div className="flex flex-col gap-1">
      {off ? <p className="px-2 py-1 text-body text-[color:var(--text-muted)]">{off}</p> : null}
      {routines.length === 0 && !off ? (
        <p className="px-2 py-1 text-body text-[color:var(--text-muted)]">{words.noRoutines(resident.name)}</p>
      ) : null}
      {routines.map((routine) => (
        <div key={routine.id} className="flex items-center gap-1">
          <RowButton onClick={() => setEditing(routine)} className="min-w-0 flex-1">
            <span className="block min-w-0 flex-1">
              <span className="block truncate text-body font-semibold text-[color:var(--text-strong)]">
                {routine.title}
              </span>
              <span className="block truncate text-meta text-[color:var(--text-muted)]">
                {scheduleWords(routine.schedule)}
              </span>
              <RoutineNote routine={routine} />
            </span>
          </RowButton>
          <OverflowMenu
            ariaLabel={words.actionsFor(routine.title)}
            items={[
              ...(off
                ? []
                : [
                    {
                      id: 'run',
                      label: words.runNow,
                      // The answer says only that it is starting. How it went comes later, as its last run.
                      onSelect: () =>
                        attempt(
                          words.routineNotRun,
                          residentsApi
                            .runRoutine(desktop, routine.id)
                            .then(() => showToast({ tone: 'neutral', title: words.routineStarted(routine.title) })),
                        ),
                    },
                  ]),
              ...(off && routine.pausedAt !== null
                ? []
                : [
                    {
                      id: 'pause',
                      label: routine.pausedAt === null ? words.pause : words.resume,
                      onSelect: () =>
                        attempt(
                          words.routineNotChanged,
                          residentsApi.pauseRoutine(desktop, routine.id, routine.pausedAt === null),
                        ),
                    },
                  ]),
              { id: 'delete', label: words.delete, destructive: true, onSelect: () => void remove(routine) },
            ]}
          />
        </div>
      ))}
      {off ? null : (
        <div className="px-2 pt-1">
          <OutlineButton onClick={() => setEditing('new')}>{words.addRoutine}</OutlineButton>
        </div>
      )}
    </div>
  )
}

function RoutineEditor({
  desktop,
  residentId,
  routine,
  onDone,
}: {
  desktop: EnvironmentTarget
  residentId: string
  routine?: ResidentRoutine
  onDone: () => void
}): JSX.Element {
  const [title, setTitle] = useState(routine?.title ?? '')
  const [prompt, setPrompt] = useState(routine?.prompt ?? '')
  const [cron, setCron] = useState(routine?.schedule.cron ?? EVERY_MORNING)
  const timezone = routine?.schedule.timezone ?? localTimeZone()
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const ready = Boolean(title.trim() && prompt.trim())

  const save = async (): Promise<void> => {
    if (!ready || saving) return
    setSaving(true)
    setProblem(null)
    try {
      await residentsApi.saveRoutine(desktop, {
        ...(routine ? { id: routine.id } : {}),
        residentId,
        title: title.trim(),
        prompt: prompt.trim(),
        schedule: { cron, timezone },
      })
      onDone()
    } catch (error) {
      setProblem(errorMessage(error))
      setSaving(false)
    }
  }
  return (
    <form
      className="flex flex-col gap-3 p-1"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Input
        aria-label={words.routineTitle}
        placeholder={words.routineTitle}
        value={title}
        maxLength={RESIDENT_ROUTINE_TITLE_MAX_CHARS}
        autoFocus
        onChange={(event) => setTitle(event.target.value)}
      />
      <Textarea
        aria-label={words.routinePrompt}
        placeholder={words.routinePrompt}
        value={prompt}
        maxLength={RESIDENT_ROUTINE_PROMPT_MAX_CHARS}
        rows={3}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <ScheduleEditor
        repeatsOnly
        schedule={{ cron, once: null }}
        timezone={timezone}
        onChange={(picked) => setCron(picked.cron)}
      />
      {problem ? (
        <InlineNotice noAction="control-beside" tone="error">
          {words.routineNotSaved}. {problem}
        </InlineNotice>
      ) : null}
      <div className="flex justify-end gap-2">
        <OutlineButton onClick={onDone}>{words.cancel}</OutlineButton>
        <PrimaryButton type="submit" busy={saving} disabled={!ready}>
          {words.save}
        </PrimaryButton>
      </div>
    </form>
  )
}
