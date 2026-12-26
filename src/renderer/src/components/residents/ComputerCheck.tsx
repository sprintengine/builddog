import { useCallback, type JSX } from 'react'

import type { ResidentComputerCheck } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { ownDesktopName, residentsApi } from '../../studio/residents'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useRead, type Read } from '../actions/useRead'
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

/** What a person can do about it: set Docker up where that is this computer, and look again. */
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
  if (!problem.canFix) return null
  // Settings › Machines sets Docker up on the computer that the person sits at, and on no other.
  const here = desktop.route === WINDOW_STUDIO_ROUTE && ownDesktopName() === null
  return (
    <>
      <OutlineButton size="md" onClick={onCheck} busy={checking}>
        {checking ? copy.actions.checking : copy.actions.checkAgain}
      </OutlineButton>
      {here ? (
        <PrimaryButton size="md" onClick={() => openSettings({ initialTab: 'machines' })}>
          {words.setUpDocker}
        </PrimaryButton>
      ) : null}
    </>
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
        title={words.cannotRunOn(name ?? ownDesktopName())}
        body={
          <>
            {words.worksInAContainer} {check.value.words}
          </>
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
