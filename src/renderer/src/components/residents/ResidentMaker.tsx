import { useState, type JSX } from 'react'

import {
  RESIDENT_JOB_MAX_CHARS,
  RESIDENT_NAME_MAX_CHARS,
  type Resident,
  type ResidentLook,
} from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { RESIDENT_CHOICES, randomResidentLook, residentColour } from '../../../../shared/resident-drawing'
import { RESIDENT_FIRST_LOOK, RESIDENT_PAINTINGS } from '../../../../shared/residents'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { residentsApi } from '../../studio/residents'
import { isImeKey } from '../../utils/imeKey'
import { CardButton, InlineNotice, Input, OutlineButton, PrimaryButton, SegmentedControl, Textarea } from '../ui'
import { ResidentHeld } from './ResidentAsks'
import { ResidentFigure } from './ResidentFigure'
import { ResidentGround } from './ResidentGround'
import { choiceName, type ResidentPart } from './residentsPlace'

const words = copy.residents
type Tab = ResidentPart | 'painting'
const TABS: Tab[] = ['colour', 'ears', 'head', 'eyes', 'snout', 'painting']

// Where an agent is made, and changed later: its face, large and alive, over
// the painting that its chat will stand on, and the choices beside it.
export function ResidentMaker({
  desktop,
  resident,
  onDone,
  onCancel,
}: {
  desktop: EnvironmentTarget
  /** The agent to change; none to make one. */
  resident?: Resident
  onDone: (resident: Resident) => void
  onCancel?: () => void
}): JSX.Element {
  const [name, setName] = useState(resident?.name ?? '')
  const [look, setLook] = useState<ResidentLook>(resident?.look ?? RESIDENT_FIRST_LOOK)
  const [painting, setPainting] = useState<string>(resident?.painting ?? 'lake')
  const [job, setJob] = useState('')
  const [tab, setTab] = useState<Tab>('colour')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const surprise = (): void => {
    setLook(randomResidentLook(Math.random))
    setPainting(RESIDENT_PAINTINGS[Math.floor(Math.random() * RESIDENT_PAINTINGS.length)]!)
  }
  const save = async (): Promise<void> => {
    const called = name.trim()
    if (!called || saving) return
    setSaving(true)
    setProblem(null)
    try {
      const draft = { name: called, look, painting }
      onDone(
        resident
          ? await residentsApi.update(desktop, resident.id, draft)
          : await residentsApi.create(desktop, { ...draft, ...(job.trim() ? { job: job.trim() } : {}) }),
      )
    } catch (error) {
      setProblem(errorMessage(error))
      setSaving(false)
    }
  }

  return (
    <ResidentGround painting={painting}>
      <form
        className="resident-maker"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <div className="flex min-w-0 flex-col items-center justify-center gap-5">
          <ResidentFigure look={look} clip="waiting-for-input" size={280} />
          <Input
            aria-label={words.name}
            placeholder={words.name}
            value={name}
            maxLength={RESIDENT_NAME_MAX_CHARS}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              // Enter that picks a word from an input method does not save.
              if (event.key === 'Enter' && isImeKey(event)) event.preventDefault()
            }}
            className="resident-name"
          />
        </div>
        <div className="resident-plate flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
          <SegmentedControl
            ariaLabel={words.choices}
            items={TABS.map((value) => ({ value, label: words.parts[value] }))}
            value={tab}
            onChange={setTab}
            className="w-full [&>*]:flex-1 [&>*]:justify-center"
          />
          <div role="group" aria-label={words.parts[tab]} className="resident-choices" data-choice={tab}>
            {tab === 'painting'
              ? RESIDENT_PAINTINGS.map((id) => (
                  <CardButton
                    key={id}
                    variant="bordered"
                    selected={painting === id}
                    aria-label={choiceName(id)}
                    onClick={() => setPainting(id)}
                    className="overflow-hidden"
                  >
                    <span data-resident-painting={id} className="block size-full" />
                  </CardButton>
                ))
              : RESIDENT_CHOICES[tab].map((id) => (
                  <CardButton
                    key={id}
                    variant="bordered"
                    selected={look[tab] === id}
                    aria-label={choiceName(id)}
                    onClick={() => setLook({ ...look, [tab]: id })}
                    className="items-center justify-center"
                  >
                    {tab === 'colour' ? (
                      <ColourSwatch id={id} />
                    ) : (
                      <ResidentFigure look={{ ...look, [tab]: id }} clip={null} size={58} />
                    )}
                  </CardButton>
                ))}
          </div>
          {resident ? (
            <ResidentHeld desktop={desktop} resident={resident} />
          ) : (
            <Textarea
              aria-label={words.job}
              placeholder={words.job}
              value={job}
              maxLength={RESIDENT_JOB_MAX_CHARS}
              rows={3}
              onChange={(event) => setJob(event.target.value)}
            />
          )}
          {problem ? (
            <InlineNotice noAction="control-beside" tone="error">
              {words.couldNotSave}. {problem}
            </InlineNotice>
          ) : null}
          <div className="flex items-center gap-2">
            <OutlineButton size="md" onClick={surprise}>
              {words.surpriseMe}
            </OutlineButton>
            <span className="flex-1" />
            {onCancel ? (
              <OutlineButton size="md" onClick={onCancel}>
                {words.cancel}
              </OutlineButton>
            ) : null}
            <PrimaryButton size="md" type="submit" busy={saving} disabled={!name.trim()}>
              {resident ? words.save : words.create}
            </PrimaryButton>
          </div>
        </div>
      </form>
    </ResidentGround>
  )
}

function ColourSwatch({ id }: { id: string }): JSX.Element {
  const { coat, trim } = residentColour(id)
  return (
    <svg viewBox="0 0 40 40" className="size-10" aria-hidden="true">
      <circle cx="20" cy="20" r="19" fill={coat} />
      <path d="M33.4 6.6A19 19 0 0 1 6.6 33.4Z" fill={trim} />
    </svg>
  )
}
