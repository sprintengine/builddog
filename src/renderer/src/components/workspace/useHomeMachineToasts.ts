import { useEffect } from 'react'

import type { HomeMachineReplaced, HomeMachineState } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { machineNameOf, resolveMachineIdentity } from '../../../../shared/machine-identity'
import { clientSupports, hostPlatform } from '../../clientCapabilities'
import { useEnvironments } from '../../hooks/useEnvironments'
import { showToast, useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { environmentStudioAvailable } from '../../studio/environmentStudio'
import {
  followHomeMachine,
  followHomeMachineReplaced,
  OWN_DESKTOP,
  pairedDesktopTarget,
} from '../../studio/homeMachine'
import { windowStudioIsAnotherMachine } from '../../studio/windowStudioClient'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { revealLabel } from '../../utils/revealLabel'

// What the home machine has to tell a person outside Settings, in the primary
// window alone, so that two windows do not say it twice
// (docs/design/home-machine.md):
//
// - A sync wrote over something on this desktop, or on a paired one. The toast
//   opens the folder that holds what was there. A window that cannot open it,
//   because it is a browser tab or the folder is on another machine, copies
//   its path instead.
// - The person has paired desktops and has chosen no home machine, so nothing
//   syncs. It is said once, and never again on this desktop. A browser tab
//   leaves it to the desktop's own window, which would say it a second time.

const words = copy.workspace.useHomeMachineToasts

/** Long enough to reach for the backup, as the update toast gives. */
const REPLACED_MS = 60_000
const SUGGESTION = 'home-machine-suggestion'

const pairedName = (name: string) =>
  machineNameOf(
    resolveMachineIdentity({ kind: 'paired', name }, useWorkspaceStore.getState().appSettings.machineMarks),
    name,
  )

/** Say what one sync wrote over. `desktop` names the paired desktop that it was on, and is null for this window's own. */
export function showHomeMachineReplacedToast(replaced: HomeMachineReplaced, desktop: string | null): void {
  const { count, items, backupFolder } = replaced
  if (count === 0) return
  const home = pairedName(replaced.homeName)
  const one = count === 1 ? items[0]?.name : undefined
  const on = desktop === null ? null : pairedName(desktop)
  const title =
    one !== undefined
      ? on === null
        ? words.replacedOne(home, one)
        : words.replacedOneOn(home, one, on)
      : on === null
        ? words.replacedMany(home, count)
        : words.replacedManyOn(home, count, on)
  const opens = desktop === null && clientSupports('reveal-in-folder') && !windowStudioIsAnotherMachine()
  const id = showToast({
    tone: 'neutral',
    title,
    description: words.kept,
    autoDismissMs: REPLACED_MS,
    actions: [
      opens
        ? {
            id: 'open',
            label: revealLabel(hostPlatform()),
            run: () => {
              useToastStore.getState().dismissToast(id)
              void window.api.showItemInFolder(backupFolder)
            },
          }
        : {
            id: 'copy',
            label: words.copyPath,
            run: () => {
              useToastStore.getState().dismissToast(id)
              void copyToClipboardWithToast(backupFolder)
            },
          },
    ],
  })
}

/** Suggest choosing a home machine, once ever, and take the toast down when one is chosen. */
export function suggestHomeMachine(state: HomeMachineState): void {
  const { dismissToast } = useToastStore.getState()
  if (state.home || state.notAllowed) return dismissToast(SUGGESTION)
  const store = useWorkspaceStore.getState()
  if (store.appSettings.homeMachineSuggested || !state.takesPart || !state.candidates.some((each) => !each.here)) return
  store.markHomeMachineSuggested()
  showToast({
    id: SUGGESTION,
    tone: 'neutral',
    title: words.chooseHome,
    description: words.chooseHomeWhy,
    autoDismissMs: false,
    actions: [
      {
        id: 'choose',
        label: words.choose,
        primary: true,
        run: () => {
          dismissToast(SUGGESTION)
          useWorkspaceStore.getState().openSettingsOverlay({ initialTab: 'machines' })
        },
      },
    ],
  })
}

export function useHomeMachineToasts(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    return followHomeMachineReplaced(OWN_DESKTOP, (replaced) => showHomeMachineReplacedToast(replaced, null))
  }, [enabled])

  useEffect(() => {
    if (!enabled || windowStudioIsAnotherMachine()) return
    return followHomeMachine(OWN_DESKTOP, (answer) => {
      if (!answer.needsUpdate) suggestHomeMachine(answer.state)
    })
  }, [enabled])

  const paired = JSON.stringify(
    useEnvironments().flatMap((entry) => (entry.connection.state === 'up' ? (pairedDesktopTarget(entry) ?? []) : [])),
  )
  useEffect(() => {
    if (!enabled || !environmentStudioAvailable()) return
    const stops = (JSON.parse(paired) as Array<{ route: string; name: string }>).map((target) =>
      followHomeMachineReplaced(target, (replaced) => showHomeMachineReplacedToast(replaced, target.name)),
    )
    return () => stops.forEach((stop) => stop())
  }, [enabled, paired])
}
