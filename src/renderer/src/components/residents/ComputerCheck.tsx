import { useCallback, useState, type JSX } from 'react'

import type { ResidentComputerCheck } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { policyAllows } from '../../../../shared/policy/policy-limits'
import { clientSupports } from '../../clientCapabilities'
import { useAppUpdateStore } from '../../store/appUpdateStore'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { ownDesktopName, residentsApi } from '../../studio/residents'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useAction } from '../actions/useAction'
import { useRead, type Read } from '../actions/useRead'
import { DogGlyph } from '../dog/DogGlyph'
import { appVersionRowAction } from '../settings/AppVersionRow'
import { ManagedByLine } from '../settings/ManagedByLine'
import { EmptyState, OutlineButton, PrimaryButton } from '../ui'

const words = copy.residents

// Whether the container that dog bots work in can run on the desktop that keeps
// them. It is asked before a person makes one: a bot that took five minutes to
// design and could then never open was the first thing that people met here.

export type ComputerProblem = NonNullable<ResidentComputerCheck['problem']>

/** Asked again with `retry`. An ask that fails is no answer, and nothing is held back for it. */
export function useComputerCheck({ route, name }: EnvironmentTarget): Read<ComputerProblem | null> {
  const read = useCallback(() => residentsApi.checkComputer({ route, name }), [route, name])
  return useRead(read)
}

/** The computer that the person sits at runs this window's app, so what can be done about it is done here. */
const isHere = (desktop: EnvironmentTarget): boolean =>
  desktop.route === WINDOW_STUDIO_ROUTE && ownDesktopName() === null

/**
 * What a person can do about it: set Docker up where that is this computer, and
 * look again, or get a newer BuildDog where this version is what stands in the way.
 */
export function ComputerProblemActions({
  desktop,
  problem,
  checking,
  onCheck,
}: {
  desktop: EnvironmentTarget
  problem: ComputerProblem
  checking: boolean
  onCheck: () => void
}): JSX.Element | null {
  const openSettings = useWorkspaceStore((state) => state.openSettingsOverlay)
  const managed = useManagedPolicy()
  const here = isHere(desktop)
  // Another computer's app is updated there, and a browser tab has none to update.
  if (!problem.canFix) {
    if (!here || !clientSupports('window-controls')) return null
    // A check would only be refused, so this says who turned updates off, as Settings does.
    if (managed && !policyAllows(managed.policy, 'updates'))
      return (
        <span className="max-w-[46ch] text-meta leading-5 text-[color:var(--text-muted)]">
          <ManagedByLine managed={managed}>
            {copy.main.updateService.updatesOffByPolicy(managed.organization)}
          </ManagedByLine>
        </span>
      )
    return <GetNewerVersion />
  }
  return (
    <>
      <OutlineButton size="md" onClick={onCheck} busy={checking}>
        {checking ? copy.actions.checking : copy.actions.checkAgain}
      </OutlineButton>
      {/* Settings › Machines sets Docker up on the computer that the person sits at, and on no other. */}
      {here ? (
        <PrimaryButton size="md" onClick={() => openSettings({ initialTab: 'machines' })}>
          {words.setUpDocker}
        </PrimaryButton>
      ) : null}
    </>
  )
}

/**
 * Looks for a newer BuildDog in place and says what it found. A version that
 * is there is fetched in Settings › General, where its download is shown.
 */
function GetNewerVersion(): JSX.Element {
  const openSettings = useWorkspaceStore((state) => state.openSettingsOverlay)
  const update = useAppUpdateStore((store) => store.state)
  const action = useAction()
  const [checked, setChecked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const checking = action.busy('check') || update?.status === 'checking'
  const next = update ? appVersionRowAction(update) : 'check'
  const found = update?.status === 'downloading' || ['download', 'restart', 'updateNow', 'installing'].includes(next)
  const check = (): void => {
    void action.run({
      key: 'check',
      failed: copy.settings.appVersionRow.couldNotCheck,
      // A check that is refused answers with its reason, which is said below and not in a toast.
      act: async () => ({ answer: await window.api.updateCheck() }),
      done: ({ answer }) => {
        useAppUpdateStore.getState().setState(answer.state)
        setRefusal(answer.ok ? null : answer.message)
        setChecked(true)
      },
    })
  }
  const said = found
    ? words.newerIsReady(update?.updateVersion ?? null)
    : checked && !checking
      ? (refusal ?? words.newestAlready)
      : null
  return (
    <span className="flex flex-col items-[inherit] gap-3">
      {said ? (
        <span role="status" className="max-w-[46ch] text-meta leading-5 text-[color:var(--text-muted)]">
          {said}
        </span>
      ) : null}
      <span>
        {found ? (
          <PrimaryButton size="md" onClick={() => openSettings({ initialTab: 'general' })}>
            {words.getTheUpdate}
          </PrimaryButton>
        ) : (
          <PrimaryButton size="md" busy={checking} onClick={check}>
            {checking ? copy.settings.appVersionRow.checking : copy.settings.appVersionRow.checkForUpdates}
          </PrimaryButton>
        )}
      </span>
    </span>
  )
}

/** In place of the maker, on a desktop where a dog bot could not run. */
export function NoComputerPage({
  desktop,
  name,
  check,
}: {
  desktop: EnvironmentTarget
  /** The desktop's name; null for this window's own. */
  name: string | null
  check: Read<ComputerProblem | null> & { value: ComputerProblem }
}): JSX.Element {
  return (
    <div className="flex h-full items-center justify-center bg-[color:var(--bg-surface)]">
      <EmptyState
        glyph={<DogGlyph className="icon-lg" />}
        title={words.cannotRunOn(name ?? ownDesktopName())}
        body={
          check.value.canFix ? (
            <>
              {words.worksInAContainer} {check.value.words}
            </>
          ) : (
            // The first thing that a person reads of dog bots, so it says what they are too.
            <>
              {words.whatItIs} {check.value.words}
            </>
          )
        }
        action={
          <ComputerProblemActions
            desktop={desktop}
            problem={check.value}
            checking={check.reading}
            onCheck={check.retry}
          />
        }
      />
    </div>
  )
}
